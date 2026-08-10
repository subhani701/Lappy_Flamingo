// P1 — the widget PROBES (live, design-time). One shared DOM observer + three class-specific
// ways to make a widget reveal its options, so the learner can drive each widget the way it
// actually opens:
//   • typeProbe     — async/search: focus, type a query, observe the results panel   (server-backed)
//   • clickProbe    — static combobox (Radix Select, listbox): click to OPEN, observe the listbox
//   • calendarProbe — date picker: click to open, observe the day grid
// Each observes with the SAME `observeOverlays`, derives a contract via the pure deriveContract,
// and RESTORES the field (clear / Escape) — never selects an option, never submits.

import type { Page } from 'playwright-core';
import type { DomBridge } from '../../../shared/runtime/widget-strategies.js';
import { deriveContract, type WidgetObservation } from '../../../shared/model/widget-contract.js';
import type { WidgetContract } from '../../../shared/recipe/recipe.js';

// Collect every SMALL floating panel that currently holds option-like rows — the general shape of
// an open dropdown / listbox / results panel / day grid, regardless of how it was opened. Pure
// observation (no clicks); serialisable so deriveContract can reason offline.
//
// `ownedId` (ARIA aria-controls / aria-owns) — when the probed control DECLARES which element is
// its popup, we scope discovery to that exact element instead of guessing among floating panels.
// This is the W3C-standard ownership relation; it fixes the case where a Radix Select's real
// listbox was mis-attributed to the full-page app shell that happens to contain it.
export async function observeOverlays(page: Page, ownedId?: string): Promise<WidgetObservation> {
  await page.evaluate('globalThis.__name = globalThis.__name || function (f) { return f; };');
  return (await page.evaluate((owned: string | null): WidgetObservation => {
    const vis = (e: Element): boolean => (e as HTMLElement).getClientRects().length > 0;
    const txt = (e: Element): string => (e.textContent ?? '').replace(/\s+/g, ' ').trim();
    const vw = window.innerWidth || 1920;
    const vh = window.innerHeight || 1080;
    const ROW_SEL = '[role="option"], [cmdk-item], [role="gridcell"], li, [class*="cursor-pointer"], [class*="option"]';
    const mkRows = (c: Element): { tag: string; role?: string; classes: string[]; clickable: boolean; text: string }[] => {
      const rowEls = Array.from(c.querySelectorAll(ROW_SEL)).filter((e) => vis(e) && txt(e) && txt(e).length < 80 && !['INPUT', 'TEXTAREA', 'LABEL'].includes(e.tagName));
      return rowEls
        .filter((e) => !rowEls.some((o) => o !== e && o.contains(e)))
        .slice(0, 12)
        .map((e) => ({
          tag: e.tagName.toLowerCase(),
          role: e.getAttribute('role') ?? undefined,
          classes: (e.getAttribute('class') ?? '').split(/\s+/).filter(Boolean).concat(e.hasAttribute('cmdk-item') ? ['cmdk-item'] : []),
          clickable: (() => { try { return getComputedStyle(e as HTMLElement).cursor === 'pointer'; } catch { return false; } })() || e.getAttribute('role') === 'option',
          text: txt(e).slice(0, 60),
        }));
    };
    // ARIA ownership: the control names its popup — observe EXACTLY that element, and NEVER fall
    // back to the general floating-panel scan (which would pick up the full-page app shell whose
    // incidental clickable rows shadow the real listbox). If the owned popup is not open yet,
    // return empty so the caller keeps polling until it renders (deterministic wait-for-condition).
    if (owned) {
      const el = document.getElementById(owned);
      if (el && vis(el)) {
        const r = (el as HTMLElement).getBoundingClientRect();
        const rows = mkRows(el);
        if (rows.length > 0) return { viewport: { w: vw, h: vh }, overlays: [{ role: el.getAttribute('role') ?? undefined, classes: (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean), width: Math.round(r.width), height: Math.round(r.height), rows }] };
      }
      return { viewport: { w: vw, h: vh }, overlays: [] }; // owned popup not open yet — no shell fallback
    }
    // Candidate containers: ARIA option containers + any positioned floating box + known portals.
    const CONT_SEL =
      '[role="listbox"], [role="menu"], [role="grid"], [role="tree"], [role="dialog"], [cmdk-list], ' +
      '[data-radix-popper-content-wrapper], [data-radix-select-viewport], [class*="popover"], [class*="dropdown"], ' +
      '[class*="absolute"], [class*="fixed"]';
    const conts = Array.from(document.querySelectorAll(CONT_SEL)).filter(vis);

    interface O { el: Element; role?: string; classes: string[]; width: number; height: number; rows: { tag: string; role?: string; classes: string[]; clickable: boolean; text: string }[] }
    const raw: O[] = [];
    for (const c of conts) {
      const r = (c as HTMLElement).getBoundingClientRect();
      if (r.width < 40 || r.height < 18) continue; // too small to be a panel
      const rows = mkRows(c);
      if (rows.length === 0) continue;
      raw.push({ el: c, role: c.getAttribute('role') ?? undefined, classes: (c.getAttribute('class') ?? '').split(/\s+/).filter(Boolean), width: Math.round(r.width), height: Math.round(r.height), rows });
    }
    // Keep INNERMOST panels: drop any candidate that contains another candidate (its wrapper).
    const overlays = raw
      .filter((o) => !raw.some((d) => d !== o && o.el.contains(d.el)))
      .map(({ role, classes, width, height, rows }) => ({ role, classes, width, height, rows }));
    return { viewport: { w: vw, h: vh }, overlays };
  }, ownedId ?? null)) as WidgetObservation;
}

// ASYNC fallback — type, then derive from the GENERAL overlay observer (not the text-anchored
// one). Catches results panels whose option text doesn't contain the typed query (so the
// text-anchored probe misses them) — e.g. a city search that renders 12 rows we still saw. Longer
// settle to absorb debounce/network. Restores the field.
export async function typeProbeObserve(page: Page, dom: DomBridge, primary: string, value: string, widgetClass?: string, ownedId?: string): Promise<WidgetContract | null> {
  if (!value.trim()) return null;
  const pt = await dom.controlPoint(primary);
  if (!pt) return null;
  try {
    await dom.clearControl(primary).catch(() => {});
    await page.mouse.click(pt.x, pt.y);
    await page.waitForTimeout(150);
    await page.keyboard.type(value, { delay: 30 });
    // POLL for the dropdown rather than waiting a fixed interval — a slow async search (e.g. the
    // country/port list, which debounces + hits the network) may render well after a fixed wait.
    // This is what makes the ROOT search (Country of Origin) learn reliably instead of flakily.
    for (let i = 0; i < 12; i++) {
      await page.waitForTimeout(300); // ~3.6s total budget
      const obs = await observeOverlays(page, ownedId);
      if (obs.overlays.some((o) => o.rows.length > 0)) {
        const c = deriveContract(obs, { widgetClass });
        if (c) return c;
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    // Restore: clear the typed text (collapses server results). NEVER Escape — it can dismiss the
    // modal form / collapse a section and corrupt the next widget's probe (F6 invariant).
    await dom.clearControl(primary).catch(() => {});
  }
}

// Close a control's OWN just-opened popup without violating the F6 invariant (no Escape, no
// click-outside): if a popup is currently open, re-trigger the control (a click-to-open widget
// toggles its own popup shut) — a target-only interaction that cannot dismiss the form.
async function closeOwnPopup(page: Page, dom: DomBridge, primary: string, ownedId?: string): Promise<void> {
  if ((await observeOverlays(page, ownedId)).overlays.length === 0) return; // nothing open
  const pt = await dom.controlPoint(primary);
  if (pt) await dom.syntheticClickAt(pt.x, pt.y).catch(() => false);
  await page.waitForTimeout(120);
}

// STATIC combobox (Radix Select / listbox) — a CLICK opens the list; typing does nothing.
// Deterministic wait-for-CONDITION (not a retry): perform ONE click, then poll only for the
// observable open state — an option panel with rows — up to a bounded timeout. Never clicks
// again. If the condition never appears within budget, returns null (the caller fails loud). If a
// panel appears but yields no derivable contract, returns null immediately (no more waiting).
export async function clickProbe(page: Page, dom: DomBridge, primary: string, widgetClass?: string, ownedId?: string): Promise<WidgetContract | null> {
  const pt = await dom.controlPoint(primary);
  if (!pt) return null;
  try {
    await dom.syntheticClickAt(pt.x, pt.y); // exactly one click
    for (let i = 0; i < 10; i++) {
      await page.waitForTimeout(250); // ~2.5s bounded budget
      const obs = await observeOverlays(page, ownedId);
      if (obs.overlays.some((o) => o.rows.length > 0)) return deriveContract(obs, { widgetClass }); // condition met — derive once
    }
    return null; // popup never opened within budget → fail loud upstream
  } catch {
    return null;
  } finally {
    await closeOwnPopup(page, dom, primary, ownedId); // target-only close — never Escape
  }
}

// DATE PICKER — click to open the calendar, observe its day grid, then close it by re-triggering
// the control (target-only; never Escape, which could dismiss the form).
export async function calendarProbe(page: Page, dom: DomBridge, primary: string): Promise<WidgetContract | null> {
  const pt = await dom.controlPoint(primary);
  if (!pt) return null;
  try {
    await dom.syntheticClickAt(pt.x, pt.y);
    await page.waitForTimeout(500);
    return deriveContract(await observeOverlays(page), { widgetClass: 'date-picker' });
  } catch {
    return null;
  } finally {
    await closeOwnPopup(page, dom, primary);
  }
}
