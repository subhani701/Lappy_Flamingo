// G3 — Evidence-based single-hop structural explorer.
// Design-Time Form Compiler, EXPLORATION-ENGINE-DESIGN.md §3–§6.
//
// From a base state, enumerate candidate interactions (from the G2 classification),
// apply each → wait for stability → DIFF the structural AND behavioral state → score its
// IMPACT → REVERT and PROVE restoration (canonical-hash equality). Every non-inert
// interaction yields a first-order dependency edge, from OBSERVED evidence only. Safe:
// never clicks submit, backs out of creation dialogs, and — per the G3 acceptance
// criteria — if an interaction cannot be reverted to the pre-probe structural state, that
// branch is STOPPED and reported rather than continued on a dirty form.
//
// Report-only in G3 (standalone `explore2` command); wiring into the Unified Form Model is
// G4–G5. Pure parts (enumerate, impact, behavioral diff, coverage) are unit-tested.

import type { Page } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractRawControls } from './extract.js';
import { monitorDomBridge } from './trusted-input.js';
import { classifyAll } from '../../shared/form-model.js';
import { diffStates, deltaSize, canonicalHash, type StructuralState } from '../../shared/form-state.js';
import type { DomBridge } from '../../shared/widget-strategies.js';
// The pure exploration core is shared verbatim with the extension's design-time
// driver (extension/learn/structural.ts). This file keeps only the Playwright
// live-drive loop; enumeration/impact/behavioral-diff/coverage live in shared.
import {
  enumerateControlInteractions,
  computeImpact,
  behavioralDiff,
  toStructural,
  type ControlObs,
  type StructuralEdge,
  type ExplorationTrace,
} from '../../shared/structural-core.js';

// Re-export the pure surface so existing importers (and the unit tests) keep the
// same module entry point.
export {
  enumerateControlInteractions,
  computeImpact,
  behavioralDiff,
  toStructural,
  columnCovered,
  coverage,
} from '../../shared/structural-core.js';
export type {
  Interaction,
  ControlObs,
  BehavioralChange,
  Impact,
  StructuralEdge,
  ExplorationMetrics,
  ExplorationTrace,
} from '../../shared/structural-core.js';

const MONITOR_BUNDLE = fileURLToPath(new URL('../../extension/dist/monitor.js', import.meta.url));

export interface Snapshot {
  structural: StructuralState;
  obs: Map<string, ControlObs>;
}

// --- live capture + drive loop ---------------------------------------------

async function captureSnapshot(page: Page): Promise<Snapshot> {
  const classified = classifyAll(await extractRawControls(page));
  const obs = new Map<string, ControlObs>();
  for (const c of classified) {
    // last-writer wins on duplicate locators (shouldn't happen post-F1/F2)
    obs.set(c.locator, {
      locator: c.locator,
      name: c.accessibleName,
      widgetClass: c.widgetClass,
      enabled: c.disabled !== true,
      required: c.required === true,
      options: c.options ?? [],
    });
  }
  const structural: StructuralState = { stepKey: '', controls: [...obs.values()].map(toStructural) };
  return { structural, obs };
}

async function stableSnapshot(page: Page): Promise<Snapshot> {
  let s = await captureSnapshot(page);
  await page.waitForTimeout(400);
  const again = await captureSnapshot(page);
  if (canonicalHash(again.structural) !== canonicalHash(s.structural)) s = again; // not yet stable → take the later
  return s;
}

const SUBMIT_WORD = /^(save|submit|create|book|confirm|update|delete|remove|send|proceed|finish)\b/i;

async function visibleDialogCount(page: Page): Promise<number> {
  return page.evaluate(() => Array.from(document.querySelectorAll('[role="dialog"]')).filter((d) => (d as HTMLElement).getClientRects().length > 0).length);
}
async function click(dom: DomBridge, pt: { x: number; y: number } | null): Promise<boolean> {
  return pt ? dom.syntheticClickAt(pt.x, pt.y) : false;
}

export async function exploreStructural(page: Page, opts: { budget?: number } = {}): Promise<ExplorationTrace> {
  const budget = opts.budget ?? 40;
  await page.evaluate(readFileSync(MONITOR_BUNDLE, 'utf8'));
  await page.evaluate('globalThis.__name = globalThis.__name || function (f) { return f; };');
  const dom = monitorDomBridge(page);

  const baseSnap = await stableSnapshot(page);
  const baseHash = canonicalHash(baseSnap.structural);
  const baseClassified = classifyAll(await extractRawControls(page)); // for enumeration (needs widgetClass/options/value)
  const knownLocators = new Set(baseSnap.obs.keys());
  const merged = new Map(baseSnap.obs);

  const candidates = enumerateControlInteractions(baseClassified);
  const edges: StructuralEdge[] = [];
  const skipped: Array<{ label: string; reason: string }> = [];
  const irreversible: Array<{ label: string; reason: string }> = [];
  let attempted = 0;
  let structuralChanges = 0;
  let behavioralChangesN = 0;
  let reverted = 0;

  for (const it of candidates) {
    const tag = `${it.label}${it.value ? `="${it.value}"` : ''}`;
    if (attempted >= budget) {
      skipped.push({ label: tag, reason: 'budget exhausted' });
      continue;
    }
    if (SUBMIT_WORD.test(it.label) || (it.value && SUBMIT_WORD.test(it.value))) {
      skipped.push({ label: tag, reason: 'submit-shaped — never interacted' });
      continue;
    }
    attempted++;

    const before = await stableSnapshot(page); // fresh each probe (honest even if a prior probe drifted)
    const beforeHash = canonicalHash(before.structural);
    const dialogsBefore = await visibleDialogCount(page);
    try {
      const pt = it.kind === 'toggle' ? await dom.controlPoint(it.locator) : await dom.selectOptionPoint(it.locator, it.value ?? '');
      if (!(await click(dom, pt))) {
        skipped.push({ label: tag, reason: 'not clickable' });
        continue;
      }
      await page.waitForTimeout(600);

      if ((await visibleDialogCount(page)) > dialogsBefore) {
        for (const name of [/^cancel$/i, /^close$/i, /^discard$/i]) {
          const c = page.getByRole('button', { name }).last();
          if ((await c.count()) > 0) {
            await c.click({ timeout: 1500 }).catch(() => {});
            break;
          }
        }
        skipped.push({ label: tag, reason: 'opened a creation dialog — backed out' });
        continue;
      }

      const after = await stableSnapshot(page);
      const delta = diffStates(before.structural, after.structural);
      const behavioral = behavioralDiff(before.obs, after.obs);
      if (deltaSize(delta) > 0) structuralChanges++;
      if (behavioral.length > 0) behavioralChangesN++;
      if (deltaSize(delta) > 0 || behavioral.length > 0) {
        const impact = computeImpact(delta, behavioral, knownLocators);
        edges.push({ interaction: it, delta, behavioral, impact, revealed: delta.added.map((c) => c.locator) });
        for (const c of delta.added) {
          if (!merged.has(c.locator)) merged.set(c.locator, after.obs.get(c.locator) ?? { locator: c.locator, name: c.locator, widgetClass: c.widgetClass, enabled: c.enabled, required: c.required, options: [] });
          knownLocators.add(c.locator);
        }
      }
    } catch {
      skipped.push({ label: tag, reason: 'interaction error' });
    } finally {
      // Revert, then PROVE restoration. If the probe can't be restored to the pre-probe
      // structural state, STOP that branch (record it) rather than continue on a dirty form.
      try {
        if (it.kind === 'toggle') await click(dom, await dom.controlPoint(it.locator));
        else if (it.value && it.revertValue) await click(dom, await dom.selectOptionPoint(it.locator, it.revertValue));
        await page.waitForTimeout(400);
      } catch {
        /* best-effort */
      }
      const restored = canonicalHash((await stableSnapshot(page)).structural);
      if (restored === beforeHash) reverted++;
      else irreversible.push({ label: tag, reason: `not restored (pre ${beforeHash} → post ${restored})` });
    }
  }

  const driftFromBaseAtEnd = canonicalHash((await stableSnapshot(page)).structural) !== baseHash;

  return {
    base: [...baseSnap.obs.values()],
    merged: [...merged.values()],
    edges,
    irreversible,
    skipped,
    metrics: {
      attempted,
      structuralChanges,
      behavioralChanges: behavioralChangesN,
      edges: edges.length,
      baseControls: baseSnap.obs.size,
      newControls: merged.size - baseSnap.obs.size,
      mergedControls: merged.size,
      irreversible: irreversible.length,
      reverted,
      driftFromBaseAtEnd,
    },
  };
}
