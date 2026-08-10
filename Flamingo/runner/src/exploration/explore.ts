// Active state exploration (Learner v2, F3) — LEARNER-V2-DESIGN §2–§4, why.md §F3.
//
// A form is a STATE MACHINE: many fields don't exist in the initial DOM. This
// drives the form into its reachable states — safely (reversible clicks, NEVER
// submit) — captures each, and DIFFS to learn which controls a trigger reveals.
// The merged set (base + revealed, each revealed control tagged with the
// activation that produced it) is what the mapper binds, so hidden columns stop
// being silently unmapped. This is what makes the human stop hand-clicking the
// Add-row / conditional buttons before capture.
//
// Two kinds of affordance are discovered GENERICALLY (by DOM pattern, never by a
// hardcoded field name):
//   - 'add-row'  — a repeatable-section adder (aria-label `add-*`, text "Add …"
//                  or "+ …"). Clicking it materialises a new row (Email/Phone/
//                  Social on Contact). Additive → NOT reverted.
//   - 'toggle'   — a boolean trigger that reveals conditional fields (Enquiry's
//                  Hazardous/Perishable/Oversized/Temperature). Reverted after.

import type { Page } from 'playwright-core';
import { extractRawControls } from '../capture/extract.js';
import type { RawControl } from '../../../shared/model/form-model.js';

export interface Activation {
  control: string; // the trigger's label
  equals: string; // 'added' (repeatable row) | 'on' (toggle)
  kind: 'add-row' | 'toggle';
  triggerLocator?: string; // how to click the trigger at replay (F4b activation step)
}
export interface ExploredControl extends RawControl {
  activation?: Activation; // present ⇒ conditional, revealed by a trigger
}
export interface ExplorationResult {
  controls: ExploredControl[];
  reveals: Array<{ trigger: string; kind: string; revealed: string[] }>;
}

// Include the (now row-unique) locator in the key, so two repeatable rows' controls
// are NOT collapsed as duplicates (their container-scoped locators differ).
const key = (c: RawControl): string => `${c.locator}::${c.accessibleName}`;

// Boolean/toggle triggers worth probing (reveal-bearing) — Enquiry cargo types.
const TOGGLE = /hazard|perishable|oversized|temperature|dangerous/i;

interface Trigger {
  kind: 'add-row' | 'toggle';
  label: string;
  ariaLabel?: string;
}

// Discover trigger buttons on the PAGE (the extractor drops standalone buttons as
// "actions", but a trigger IS a standalone button). Scoped to the open dialog.
async function discoverTriggers(page: Page): Promise<Trigger[]> {
  return page.evaluate((togglePat: string) => {
    const toggleRe = new RegExp(togglePat, 'i');
    const vis = (e: Element): boolean => (e as HTMLElement).getClientRects().length > 0;
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"]')).filter(vis);
    const root: ParentNode = dialogs[dialogs.length - 1] ?? document;
    const out: Array<{ kind: 'add-row' | 'toggle'; label: string; ariaLabel?: string }> = [];
    const seen = new Set<string>();
    for (const b of Array.from(root.querySelectorAll('button'))) {
      if (!vis(b)) continue;
      const aria = (b.getAttribute('aria-label') || '').trim();
      const text = (b.textContent || '').replace(/\s+/g, ' ').trim();
      // add-row: aria-label "add-email" etc., or a short "Add …" / "+ …" button.
      if (/^add[-\s]/i.test(aria) || /^\+?\s*add\b/i.test(text) || /^\+\s*\w/.test(text)) {
        const label = aria || text;
        if (label && !seen.has('a:' + label)) {
          seen.add('a:' + label);
          out.push({ kind: 'add-row', label, ariaLabel: aria || undefined });
        }
        continue;
      }
      // toggle: cargo-type reveal buttons (short label matching the pattern).
      if (text && text.length < 40 && toggleRe.test(text) && !seen.has('t:' + text)) {
        seen.add('t:' + text);
        out.push({ kind: 'toggle', label: text });
      }
    }
    return out;
  }, TOGGLE.source);
}

export async function exploreForm(page: Page): Promise<ExplorationResult> {
  const base = await extractRawControls(page);
  const seen = new Set(base.map(key));
  const merged = new Map<string, ExploredControl>(base.map((c) => [key(c), c]));
  const reveals: ExplorationResult['reveals'] = [];

  const countDialogs = (): Promise<number> =>
    page.evaluate(() => Array.from(document.querySelectorAll('[role="dialog"]')).filter((d) => (d as HTMLElement).getClientRects().length > 0).length);

  const triggers = await discoverTriggers(page);
  for (const t of triggers) {
    const btn = t.ariaLabel
      ? page.locator(`[aria-label="${t.ariaLabel.replace(/"/g, '\\"')}"]`).first()
      : page.getByRole('button', { name: new RegExp('^' + t.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }).first();
    if ((await btn.count()) === 0) continue;

    const dialogsBefore = await countDialogs();
    try {
      await btn.click({ timeout: 2000 });
      await page.waitForTimeout(700);

      // Guard: a repeatable-row adder reveals fields IN PLACE. If the click opened
      // a NEW dialog, it's a "+ Add New" entity-CREATION modal (e.g. "Add New
      // Service" → the "Create Associated Service" dialog), not a row on this form.
      // Back out (Cancel/Close) and do NOT capture it — it pollutes the model and
      // leaves the form dirty.
      if ((await countDialogs()) > dialogsBefore) {
        for (const name of [/^cancel$/i, /^close$/i, /^discard$/i]) {
          const btnCancel = page.getByRole('button', { name }).last();
          if ((await btnCancel.count()) > 0) {
            await btnCancel.click({ timeout: 1500 }).catch(() => {});
            break;
          }
        }
        await page.waitForTimeout(300);
        reveals.push({ trigger: t.label, kind: t.kind, revealed: ['(skipped — opens a creation dialog)'] });
        continue;
      }

      const after = await extractRawControls(page);
      const revealed = after.filter((c) => !seen.has(key(c)));
      if (revealed.length > 0) {
        // How the runtime re-activates this trigger: prefer the stable aria-label
        // (add-email), else match the button by its text.
        const triggerLocator = t.ariaLabel ? `[aria-label="${t.ariaLabel}"]` : `getByRole:button[name="${t.label}"]`;
        reveals.push({ trigger: t.label, kind: t.kind, revealed: revealed.map((c) => c.accessibleName) });
        for (const c of revealed) {
          const k = key(c);
          if (!merged.has(k)) merged.set(k, { ...c, activation: { control: t.label, equals: t.kind === 'add-row' ? 'added' : 'on', kind: t.kind, triggerLocator } });
          seen.add(k);
        }
      }
    } catch {
      /* trigger not clickable — skip */
    } finally {
      // A toggle is a MODE change → revert so it doesn't pollute later captures.
      // A revealed repeatable ROW is a new instance (additive) → keep it.
      if (t.kind === 'toggle') {
        try {
          await btn.click({ timeout: 2000 });
          await page.waitForTimeout(300);
        } catch {
          /* best effort */
        }
      }
    }
  }

  return { controls: [...merged.values()], reveals };
}

// Back-compat alias for the earlier toggle-only name.
export const exploreConditionals = exploreForm;
