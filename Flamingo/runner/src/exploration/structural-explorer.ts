// G3 — Playwright/CDP adapter over the host-agnostic exploration core.
//
// The actual algorithm (apply → diff → score → revert-and-prove) lives in
// shared/exploration/structural-explorer.ts, so it runs identically here
// (CDP-connected Chrome) and inside the extension's content script (no CDP
// at all). This file supplies only the Playwright-specific pieces: capturing
// a snapshot via page.evaluate, page.waitForTimeout for settle/revert waits,
// and a Playwright-native dialog-cancel-button lookup.
//
// Report-only in G3 (standalone `explore2` command); wiring into the Unified
// Form Model is G4-G5.

import type { Page } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractRawControls } from '../capture/extract.js';
import { monitorDomBridge } from '../capture/trusted-input.js';
import { classifyAll } from '../../../shared/model/form-model.js';
import {
  exploreStructural as exploreStructuralCore,
  toStructural,
  type Snapshot,
  type ExplorationHost,
  type ExplorationTrace,
  type ControlObs,
} from '../../../shared/exploration/structural-explorer.js';
import type { StructuralState } from '../../../shared/model/form-state.js';

// Re-export everything else unchanged — explore2.ts and any other importer
// of the pure helpers (enumerateControlInteractions, computeImpact, etc.)
// keeps working against this same path with zero changes.
export * from '../../../shared/exploration/structural-explorer.js';

const MONITOR_BUNDLE = fileURLToPath(new URL('../../../extension/dist/monitor.js', import.meta.url));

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
      verify: c.strategy.verify,
    });
  }
  const structural: StructuralState = { stepKey: '', controls: [...obs.values()].map(toStructural) };
  return { structural, obs };
}

export function playwrightExplorationHost(page: Page): ExplorationHost {
  const dom = monitorDomBridge(page);
  return {
    snapshot: () => captureSnapshot(page),
    classify: async () => classifyAll(await extractRawControls(page)),
    wait: (ms) => page.waitForTimeout(ms),
    dom,
    dialogCount: () =>
      page.evaluate(() => Array.from(document.querySelectorAll('[role="dialog"]')).filter((d) => (d as HTMLElement).getClientRects().length > 0).length),
    dismissDialog: async () => {
      for (const name of [/^cancel$/i, /^close$/i, /^discard$/i]) {
        const c = page.getByRole('button', { name }).last();
        if ((await c.count()) > 0) {
          await c.click({ timeout: 1500 }).catch(() => {});
          break;
        }
      }
    },
  };
}

// The pre-existing public API (page in, trace out) — unchanged signature so
// explore2.ts needs no changes at all.
export async function exploreStructural(page: Page, opts: { budget?: number; depth?: number } = {}): Promise<ExplorationTrace> {
  await page.evaluate(readFileSync(MONITOR_BUNDLE, 'utf8'));
  await page.evaluate('globalThis.__name = globalThis.__name || function (f) { return f; };');
  return exploreStructuralCore(playwrightExplorationHost(page), opts);
}
