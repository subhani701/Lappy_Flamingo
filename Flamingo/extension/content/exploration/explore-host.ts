// The extension's own ExplorationHost — the content-script side of the G3
// port. Runs the exact same algorithm (shared/exploration/structural-explorer.ts)
// the CDP-based runner uses, but with ZERO messaging: capture, DOM primitives,
// and dialog handling are all already running in-page, unlike the Playwright
// host which round-trips every one of these through page.evaluate.
//
// Per this codebase's own rule for extension/runtime/monitor/ (see its
// ARCHITECTURE.md §12), anything outside that folder — this file included —
// only imports from its index.ts barrel, never a file underneath it directly.

import { controlPoint, selectOptionPoint, syntheticClickAt, markBaselineDialogs, dismissStrayDialogs } from '../../runtime/monitor/index.js';
import { extractRawControlsInPage } from '../../../shared/capture/extract-in-page.js';
import { fuseControls } from '../../../shared/capture/fuse-controls.js';
import { classifyAll } from '../../../shared/model/form-model.js';
import { toStructural, type Snapshot, type ExplorationHost, type ControlObs } from '../../../shared/exploration/structural-explorer.js';
import type { StructuralState } from '../../../shared/model/form-state.js';

function captureClassified() {
  return classifyAll(fuseControls(extractRawControlsInPage()));
}

function captureSnapshot(): Snapshot {
  const classified = captureClassified();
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

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const DIALOG_SEL = '[role="dialog"], [aria-modal="true"]';
function countVisibleDialogs(): number {
  return Array.from(document.querySelectorAll(DIALOG_SEL)).filter((d) => (d as HTMLElement).getClientRects().length > 0).length;
}

// Marks whatever's open right now (e.g. the form itself, if it IS a modal) as
// baseline exactly once — those dialogs are never dismissed as "stray" by
// dismissDialog() below. Call once per learn session, before exploration
// starts, matching how the run-time monitor uses the same guard for a fill.
export function contentExplorationHost(): ExplorationHost {
  markBaselineDialogs();
  return {
    snapshot: async () => captureSnapshot(),
    // The full classified control list — richer than snapshot()'s ControlObs
    // (carries value/placeholder/etc.), needed for interaction enumeration.
    classify: async () => captureClassified(),
    wait,
    dom: {
      controlPoint: async (primary: string) => controlPoint(primary),
      selectOptionPoint: async (primary: string, value: string) => selectOptionPoint(primary, value),
      syntheticClickAt: async (x: number, y: number) => syntheticClickAt(x, y),
    },
    dialogCount: async () => countVisibleDialogs(),
    dismissDialog: async () => {
      dismissStrayDialogs();
    },
  };
}
