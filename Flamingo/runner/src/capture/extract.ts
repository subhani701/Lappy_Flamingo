// Rich structured page capture (Learner v2, P1b) — see LEARNER-V2-DESIGN.md §6.
//
// The actual in-page extraction algorithm lives in
// shared/capture/extract-in-page.ts — ONE implementation shared with the
// extension's content script (which calls it directly, no page.evaluate
// boundary needed since it's already running in-page). This file is the
// Playwright/CDP side: it passes that function BY REFERENCE to page.evaluate
// (which serializes and re-runs it in the browser context) and then does the
// Node-side name fusion + locator-chain building that only this side needs.
//
// Scoping rules the shared extractor applies (see that file for the full
// rationale):
//   - capture only inside the FORM ROOT (the ancestor of the Submit button that
//     also holds the form heading) — excludes top-nav and the left sidebar;
//   - STANDALONE plain buttons are actions (Submit, Add New Service…), not fields
//     — only popup-triggers and collapsed button-GROUPS are captured;
//   - a run of >=3 short-named sibling buttons is collapsed into ONE button-group
//     control (Incoterms) with its options;
//   - recurses into open shadow roots and same-origin iframes.

import type { Page } from 'playwright-core';
import type { RawControl } from '../../../shared/model/form-model.js';
import { extractRawControlsInPage, extractFormMetaInPage } from '../../../shared/capture/extract-in-page.js';
import { fuseControls } from '../../../shared/capture/fuse-controls.js';

export async function extractRawControls(page: Page): Promise<RawControl[]> {
  // tsx/esbuild wraps named inner functions with a `__name` helper not shipped to
  // the page — define a no-op so the evaluated extractor resolves it.
  await page.evaluate('globalThis.__name = globalThis.__name || function (f) { return f; };');
  const raw = await page.evaluate(extractRawControlsInPage);
  return fuseControls(raw as RawControl[]);
}

// Discovery-only: fields living inside an iframe (same-origin OR cross-origin —
// Playwright/CDP can evaluate in either, unlike a content script bound by the
// same-origin policy). Deliberately NOT merged into extractRawControls's return:
// the run-time monitor (extension/content/content.ts) is a single content
// script with no frame-targeting infrastructure, so a locator captured here
// cannot be resolved or filled at replay time today. Feeding it into the same
// array the compiler binds columns against would silently produce an
// unfillable step — this exists purely so the operator/learner SEES the gap
// (e.g. a legacy `<frame>`-based SAP GUI-for-HTML transaction) instead of it
// being invisible. Wiring real cross-frame fill support is a separate,
// evidence-gated piece of work (see docs on the cross-origin-iframe roadmap).
export interface FrameFieldSummary {
  frameUrl: string;
  fieldCount: number;
  sampleNames: string[];
}

export async function discoverFrameFields(page: Page): Promise<FrameFieldSummary[]> {
  const out: FrameFieldSummary[] = [];
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    try {
      const names = await frame.evaluate(() => {
        const clean = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
        const visible = (el: Element): boolean => el.getClientRects().length > 0;
        const nameOf = (el: Element): string => {
          const al = clean(el.getAttribute('aria-label'));
          if (al) return al;
          const id = (el as HTMLElement).id;
          if (id) {
            const lab = document.querySelector(`label[for="${CSS.escape(id)}"]`);
            if (lab) return clean(lab.textContent);
          }
          return clean(el.closest('label')?.textContent) || clean((el as HTMLInputElement).placeholder) || '';
        };
        const els = Array.from(document.querySelectorAll('input, textarea, select')).filter(visible);
        return els.map(nameOf).filter(Boolean);
      });
      if (names.length > 0) out.push({ frameUrl: frame.url(), fieldCount: names.length, sampleNames: names.slice(0, 10) });
    } catch {
      // A detached/navigating/permission-restricted frame — skip it. This is a
      // best-effort discovery pass, never a hard failure for the whole capture.
    }
  }
  return out;
}

// The form's submit button name and heading — for assembling the draft's
// `submit` locator and `readySelector`. Kept separate from controls (submit is an
// action, not a field).
export async function extractFormMeta(page: Page): Promise<{ submitName: string; heading: string }> {
  await page.evaluate('globalThis.__name = globalThis.__name || function (f) { return f; };');
  return page.evaluate(extractFormMetaInPage);
}
