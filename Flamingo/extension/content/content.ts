// Content script — the Chrome-facing half of the run-time monitor (§9.1).
//
// It waits for the operator (popup → background → here), calls the shared
// monitor to touch the page, and verifies the confirmation after a submit. The
// DOM work lives in monitor.ts, shared with the runner's dry-run. This file is
// only the Chrome glue.
//
// It does NOT act on its own — nothing happens until the operator presses the
// button in the popup. The one exception is resumeIfMidRun(), which only checks
// the outcome of a submit this extension itself performed.

import { fillForm, submitRecipe, checkSuccess, rectOf, optionRect, clickOption, clearControl, controlPoint, submitPoint, readControl, focusedInScope, focusControl, selectOptionPoint, readSelectedOption, syntheticClickAt, syntheticType, syntheticKey, resolve } from '../runtime/monitor/index.js';
import type { Recipe } from '../../shared/recipe/recipe.js';
import { extractFormMetaInPage } from '../../shared/capture/extract-in-page.js';
import { exploreStructural } from '../../shared/exploration/structural-explorer.js';
import { contentExplorationHost } from './exploration/explore-host.js';

interface RunMessage {
  type: 'RUN';
  recipe: Recipe;
  record: Record<string, unknown>;
  dryRun: boolean;
}

// The content script owns the DOM. `RUN` fills the plain fields; the DOM_* calls
// are the DomBridge the background uses while driving comboboxes/button-groups
// with SYNTHETIC input — the browser side of the shared widget strategy.
chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  // Only this extension's own background worker may drive the page this way —
  // a content script listener with no sender check is reachable by anything
  // that can post a runtime message.
  if (sender.id !== chrome.runtime.id) return;
  const m = message as { type?: string; arg?: string; contract?: import('../runtime/monitor/index.js').OptionContract };
  switch (m.type) {
    case 'RUN': {
      const run = message as RunMessage;
      // fillForm is async now (a click-action step waits for the DOM it just
      // opened to settle before the next step looks for fields inside it) —
      // keep the reply channel open, same pattern as LEARN_EXPLORE.
      fillForm(run.recipe, run.record, { dryRun: run.dryRun }).then(sendResponse);
      return true;
    }
    case 'SUBMIT': {
      const run = message as RunMessage;
      sendResponse(submitRecipe(run.recipe));
      return;
    }
    // Success check on the CURRENT page (SPA saves don't reload, so the
    // background asks for it right after submit instead of waiting for a reload).
    case 'CHECK': {
      const run = message as RunMessage;
      sendResponse(checkSuccess(run.recipe));
      return;
    }
    case 'DOM_RECT_OF':
      sendResponse(rectOf(m.arg ?? ''));
      return;
    case 'DOM_OPTION_RECT':
      sendResponse(optionRect(m.arg ?? '', m.contract));
      return;
    case 'DOM_CLICK_OPTION':
      sendResponse(clickOption(m.arg ?? '', m.contract));
      return;
    case 'DOM_CLEAR_CONTROL':
      sendResponse(clearControl(m.arg ?? ''));
      return;
    case 'DOM_CONTROL_POINT':
      sendResponse(controlPoint(m.arg ?? ''));
      return;
    case 'DOM_SUBMIT_POINT':
      // async (spans two animation frames) → keep the reply channel open.
      void submitPoint(m.arg ?? '').then(sendResponse);
      return true;
    case 'DOM_READ_CONTROL':
      sendResponse(readControl(m.arg ?? ''));
      return;
    case 'DOM_SELECT_POINT': {
      const a = message as { arg?: string; value?: string };
      sendResponse(selectOptionPoint(a.arg ?? '', a.value ?? ''));
      return;
    }
    case 'DOM_READ_SELECTED':
      sendResponse(readSelectedOption(m.arg ?? ''));
      return;
    // The synthetic input tier — the operator's default, needing no debugger.
    case 'DOM_SYNTH_CLICK': {
      const [x, y] = (m.arg ?? '').split(',').map(Number);
      sendResponse(syntheticClickAt(x ?? 0, y ?? 0));
      return;
    }
    case 'DOM_SYNTH_TYPE':
      sendResponse(syntheticType(m.arg ?? ''));
      return;
    case 'DOM_SYNTH_KEY':
      sendResponse(syntheticKey(m.arg ?? ''));
      return;
    case 'DOM_FOCUSED_IN_SCOPE':
      sendResponse(focusedInScope());
      return;
    case 'DOM_FOCUS_CONTROL':
      sendResponse(focusControl(m.arg ?? ''));
      return;
    // Extension-native design-time capture + exploration (§4.1 steps 1-2, run
    // from the extension itself — no CDP, no runner). Same G3 algorithm the
    // CDP-based runner uses (shared/exploration/structural-explorer.ts),
    // driven through this content script's own DOM primitives (explore-host.ts)
    // with zero messaging inside the loop — unlike the Playwright host, which
    // round-trips every probe through page.evaluate. A single-state capture
    // (what LEARN_EXTRACT used to do standalone) is just this with budget: 0 —
    // a strict superset, since it also gets the settle-time stability check.
    // Long-running (a full exploration can take 60-90s) — keep the reply
    // channel open, same pattern as DOM_SUBMIT_POINT.
    case 'LEARN_EXPLORE': {
      const opts = message as { budget?: number; depth?: number };
      exploreStructural(contentExplorationHost(), { budget: opts.budget, depth: opts.depth }).then(sendResponse);
      return true;
    }
    case 'LEARN_META':
      sendResponse(extractFormMetaInPage());
      return;
    // Playwright-style waitForSelector — the counterpart to background.ts
    // navigating the tab to a recipe's entryUrl. A fresh navigation reloads
    // this content script from scratch, so there's nothing to poll until the
    // new document is ready; this call only starts once that's true.
    case 'WAIT_READY': {
      const w = message as { selector?: string; timeoutMs?: number };
      waitForSelector(w.selector ?? '', w.timeoutMs ?? 15_000).then((ready) => sendResponse({ ready }));
      return true;
    }
    default:
      return;
  }
});

function waitForSelector(selector: string, timeoutMs: number): Promise<boolean> {
  return new Promise((finish) => {
    const deadline = Date.now() + timeoutMs;
    const tick = (): void => {
      if (resolve(selector) !== null) return finish(true);
      if (Date.now() >= deadline) return finish(false);
      setTimeout(tick, 200);
    };
    tick();
  });
}

void resumeIfMidRun();

interface ActiveRunReply {
  ok?: boolean;
  run?: { phase?: string; recipe?: Recipe };
}

// If this extension submitted from this tab a moment ago, this page is the
// result — verify it and report the outcome to the background (the popup has
// usually closed during navigation, so it is told later, on reopen).
async function resumeIfMidRun(): Promise<void> {
  const reply = (await ask({ type: 'GET_ACTIVE_RUN' })) as ActiveRunReply | undefined;
  const run = reply?.run;
  if (!reply?.ok || !run || run.phase !== 'submitted' || !run.recipe) return;

  const result = checkSuccess(run.recipe);
  await ask({ type: 'RUN_RESULT', result });
}

function ask(message: unknown): Promise<unknown> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (reply: unknown) => resolve(reply));
  });
}
