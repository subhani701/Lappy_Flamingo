// F6 — live widget probe (design-time only) — LEARNER-V2-DESIGN §F6.
//
// Drives one widget to LEARN its interaction contract: focus it, type a safe probe
// value, observe what overlay/panel/rows appear, derive a stable contract, then
// RESTORE the field. Safety (enterprise-live): only ever types into the target
// control; never clicks an option, never presses Enter/Escape, never clicks outside
// (which would dismiss a modal form), never submits. Worst case: a few typed
// characters that are then cleared.
//
// The control is located with the SAME proximity resolver the run-time uses (the
// monitor's controlPoint), not Playwright's strict getByLabel — this portal's
// labels are proximity-only, so getByLabel would resolve nothing.

import type { Page } from 'playwright-core';
import type { DomBridge } from '../../../shared/runtime/widget-strategies.js';
import { deriveContract, type WidgetObservation } from '../../../shared/model/widget-contract.js';
import type { WidgetContract } from '../../../shared/recipe/recipe.js';

export async function probeWidgetContract(page: Page, dom: DomBridge, primary: string, probeValue: string, widgetClass?: string): Promise<WidgetContract | null> {
  if (!probeValue.trim()) return null;
  const pt = await dom.controlPoint(primary); // proximity-resolved, guarded click point
  if (!pt) return null;

  try {
    await dom.clearControl(primary).catch(() => {});
    await page.mouse.click(pt.x, pt.y); // focus the control
    await page.waitForTimeout(150);
    await page.keyboard.type(probeValue, { delay: 30 }); // REAL keystrokes render server-backed options
    await page.waitForTimeout(1200);

    // tsx/esbuild may inject a __name helper into the serialized observer.
    await page.evaluate('globalThis.__name = globalThis.__name || function (f) { return f; };');
    const obs = (await page.evaluate((want: string): WidgetObservation => {
      const vis = (e: Element): boolean => (e as HTMLElement).getClientRects().length > 0;
      const txt = (e: Element): string => (e.textContent ?? '').replace(/\s+/g, ' ').trim();
      const clickable = (e: Element): boolean => {
        try {
          return getComputedStyle(e as HTMLElement).cursor === 'pointer';
        } catch {
          return false;
        }
      };
      const floating = (e: Element): boolean => {
        const p = getComputedStyle(e as HTMLElement).position;
        return p === 'absolute' || p === 'fixed';
      };
      const vw = window.innerWidth || 1920;
      const vh = window.innerHeight || 1080;
      const wl = want.toLowerCase();
      const wf = wl.split(/\s+/)[0] ?? wl; // first word — server lists often show a fuller label

      // The matched option shows the probe text; find the small floating panel around it.
      const matches: Element[] = [];
      for (const e of Array.from(document.querySelectorAll('body *'))) {
        if (!vis(e) || ['INPUT', 'TEXTAREA', 'SCRIPT', 'STYLE', 'LABEL'].includes(e.tagName)) continue;
        const t = txt(e).toLowerCase();
        if (t.length > 80 || !(t.includes(wl) || (wf.length >= 3 && t.includes(wf)))) continue;
        if (e.querySelector('input, textarea')) continue; // a form region, not an option
        matches.push(e);
      }

      const seen = new Set<Element>();
      const overlays: WidgetObservation['overlays'] = [];
      for (const m of matches) {
        let container: Element | null = null;
        let a: Element | null = m;
        for (let i = 0; i < 8 && a; i++) {
          const r = (a as HTMLElement).getBoundingClientRect();
          const full = r.width > vw * 0.9 && r.height > vh * 0.9;
          const role = a.getAttribute('role') ?? '';
          if (!full && (floating(a) || ['listbox', 'menu', 'dialog', 'grid'].includes(role))) container = a;
          a = a.parentElement;
        }
        if (!container || seen.has(container)) continue;
        seen.add(container);
        const r = (container as HTMLElement).getBoundingClientRect();
        const rowEls = Array.from(container.querySelectorAll('*')).filter(
          (e) => vis(e) && (e.getAttribute('role') === 'option' || e.hasAttribute('cmdk-item') || clickable(e)) && txt(e) && txt(e).length < 80,
        );
        const rows = rowEls
          .filter((e) => !rowEls.some((o) => o !== e && o.contains(e))) // top-level rows only
          .slice(0, 12)
          .map((e) => ({
            tag: e.tagName.toLowerCase(),
            role: e.getAttribute('role') ?? undefined,
            classes: (e.getAttribute('class') ?? '').split(/\s+/).filter(Boolean).concat(e.hasAttribute('cmdk-item') ? ['cmdk-item'] : []),
            clickable: clickable(e) || e.getAttribute('role') === 'option',
            text: txt(e).slice(0, 60),
          }));
        overlays.push({
          role: container.getAttribute('role') ?? undefined,
          classes: (container.getAttribute('class') ?? '').split(/\s+/).filter(Boolean),
          width: Math.round(r.width),
          height: Math.round(r.height),
          rows,
        });
      }
      return { viewport: { w: vw, h: vh }, overlays };
    }, probeValue)) as WidgetObservation;

    return deriveContract(obs, { widgetClass });
  } catch {
    return null;
  } finally {
    // Restore: clear the probe text (collapses the results). NEVER click an option /
    // outside / Escape — those select or close the modal form.
    await dom.clearControl(primary).catch(() => {});
  }
}
