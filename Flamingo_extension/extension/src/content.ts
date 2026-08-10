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

import { fillForm, submitRecipe, checkSuccess, readBack, rectOf, optionRect, clickOption, pickFirstOption, dismissOverlays, dialogCount, closeStrayDialog, clearControl, controlPoint, submitPoint, readControl, focusedInScope, focusControl, selectOptionPoint, selectAnyOptionPoint, readSelectedOption, setNativeSelect, setNativeMultiSelect, fillOtpGroup, readOtpGroup, syntheticClickAt, syntheticType, syntheticKey, clickLocator, countRowContainers } from './runtime/monitor.js';
import { hasOpenOptionPanel } from './runtime/widgets/dropdown/option-panels.js';
import { captureRawControls, captureFormMeta, discoverTriggers, visibleDialogCount, probeObserve, detectRepeatGroups } from './learn/capture.js';
import { probeFieldValidation, type ValidationProbeTarget } from './learn/validate.js';
import type { Recipe, DraftRecipe } from '../../shared/recipe.js';
import type { RowScope } from '../../shared/widget-strategies.js';

interface RunMessage {
  type: 'RUN';
  recipe: Recipe;
  record: Record<string, unknown>;
  dryRun: boolean;
}

// One message in, one result out (or a promise of one) — no sendResponse
// plumbing here, so the exact same function handles a lone message AND each
// op inside a DOM_BATCH/LEARN_BATCH without any duplicated dispatch logic.
function dispatchOne(message: unknown): unknown {
  const m = message as {
    type?: string;
    arg?: string;
    value?: string;
    values?: string[];
    contract?: import('./runtime/monitor.js').OptionContract;
    draft?: DraftRecipe;
    ops?: unknown[];
    // RepeatGroup field scoping — present only on a fillRepeatGroup call
    // (see shared/widget-strategies.ts's RowScope doc comment). Absent for
    // every flat-step message, which resolves exactly as it always has.
    scope?: RowScope;
    rowLocator?: RowScope['rowLocator'];
    // A validation probe's target field list (see learn/validate.ts's doc
    // comment) — present only on LEARN_PROBE_VALIDATION.
    targets?: ValidationProbeTarget[];
  };
  switch (m.type) {
    case 'RUN': {
      const run = message as RunMessage;
      return fillForm(run.recipe, run.record, { dryRun: run.dryRun });
    }
    case 'SUBMIT': {
      const run = message as RunMessage;
      return submitRecipe(run.recipe);
    }
    // Success check on the CURRENT page (SPA saves don't reload, so the
    // background asks for it right after submit instead of waiting for a reload).
    case 'CHECK': {
      const run = message as RunMessage;
      return checkSuccess(run.recipe);
    }
    case 'DOM_RECT_OF':
      return rectOf(m.arg ?? '', m.scope);
    case 'DOM_OPTION_RECT':
      return optionRect(m.arg ?? '', m.contract);
    case 'DOM_CLICK_OPTION':
      return clickOption(m.arg ?? '', m.contract);
    case 'DOM_PICK_FIRST_OPTION':
      return pickFirstOption(m.contract);
    case 'DOM_DISMISS_OVERLAYS':
      return dismissOverlays();
    case 'DOM_DIALOG_COUNT':
      return dialogCount();
    case 'DOM_CLOSE_STRAY_DIALOG':
      return closeStrayDialog(m.arg);
    case 'DOM_CLEAR_CONTROL':
      return clearControl(m.arg ?? '', m.scope);
    case 'DOM_CONTROL_POINT':
      return controlPoint(m.arg ?? '', m.scope);
    // resolve-then-click in one round trip — the single most repeated
    // two-message idiom in the learn orchestrator's apply/revert loops.
    case 'DOM_CLICK_LOCATOR':
      return clickLocator(m.arg ?? '');
    case 'DOM_SUBMIT_POINT':
      return submitPoint(m.arg ?? ''); // async — resolved uniformly, see the listener below
    case 'DOM_READ_CONTROL':
      return readControl(m.arg ?? '', m.scope);
    case 'DOM_SELECT_POINT':
      return selectOptionPoint(m.arg ?? '', m.value ?? '', m.scope);
    case 'DOM_SELECT_ANY_POINT':
      return selectAnyOptionPoint(m.arg ?? '', m.scope);
    case 'DOM_SET_SELECT':
      return setNativeSelect(m.arg ?? '', m.value ?? '');
    case 'DOM_SET_MULTI_SELECT':
      return setNativeMultiSelect(m.arg ?? '', m.values ?? [], m.scope);
    case 'DOM_FILL_OTP_GROUP':
      return fillOtpGroup(m.arg ?? '', m.value ?? '', m.scope);
    case 'DOM_READ_OTP_GROUP':
      return readOtpGroup(m.arg ?? '', m.scope);
    case 'DOM_READ_SELECTED':
      return readSelectedOption(m.arg ?? '', m.scope);
    // The synthetic input tier — the operator's default, needing no debugger.
    case 'DOM_SYNTH_CLICK': {
      const [x, y] = (m.arg ?? '').split(',').map(Number);
      return syntheticClickAt(x ?? 0, y ?? 0);
    }
    case 'DOM_SYNTH_TYPE':
      return syntheticType(m.arg ?? '');
    case 'DOM_SYNTH_KEY':
      return syntheticKey(m.arg ?? '');
    case 'DOM_FOCUSED_IN_SCOPE':
      return focusedInScope(m.scope);
    case 'DOM_FOCUS_CONTROL':
      return focusControl(m.arg ?? '', m.scope);
    // RepeatGroup support: how many row containers currently match a group's
    // rowLocator, live — fillRepeatGroup uses this to decide how many times
    // to click addRowTrigger and to bound how many rows it fills.
    case 'DOM_COUNT_ROW_CONTAINERS':
      return countRowContainers(m.rowLocator ?? { primary: '' });
    // --- design-time capture (§4.1) — the learner's DOM half runs here -------
    case 'LEARN_EXTRACT':
      return captureRawControls();
    case 'LEARN_META':
      return captureFormMeta();
    case 'LEARN_TRIGGERS':
      return discoverTriggers();
    case 'LEARN_DIALOGS':
      return visibleDialogCount();
    case 'LEARN_PROBE_OBSERVE':
      return probeObserve(m.arg ?? '');
    // Repeated-row structures (SAP-style line items) — see
    // learn/capture.ts's detectRepeatGroups() doc comment.
    case 'LEARN_DETECT_REPEAT_GROUPS':
      return detectRepeatGroups();
    // Field validation probing (learn/validate.ts's doc comment) — fills a
    // boundary/invalid value, blurs, reads native + evidence-based validation
    // signals, then restores the original value. Never touches Submit.
    case 'LEARN_PROBE_VALIDATION':
      return probeFieldValidation(m.targets ?? []);
    // Pure observation, no side effect: did the button the orchestrator just
    // clicked open a real dropdown/suggestion panel? (F4c — evidence-based
    // combobox-trigger discovery, see learn/orchestrator.ts's `walk()`.)
    case 'LEARN_OPTION_PANEL_OPEN':
      return hasOpenOptionPanel();
    case 'LEARN_READBACK':
      return readBack((m.draft as unknown) as Recipe);
    // A batch of ops, dispatched in order through this SAME function — one
    // chrome.tabs.sendMessage round trip instead of one per op. Exploration's
    // hot paths (resolve+click, dialog-check+extract) are the primary
    // beneficiary; see learn/orchestrator.ts and learn/structural.ts.
    case 'DOM_BATCH':
    case 'LEARN_BATCH':
      return Promise.all((m.ops ?? []).map((op) => dispatchOne(op)));
    default:
      return undefined;
  }
}

// The content script owns the DOM. `RUN` fills the plain fields; the DOM_* calls
// are the DomBridge the background uses while driving comboboxes/button-groups
// with SYNTHETIC input — the browser side of the shared widget strategy.
//
// Every reply is resolved through the SAME async path (Promise.resolve(...).then),
// whether dispatchOne returned a plain value or a promise — this is what lets
// DOM_SUBMIT_POINT (genuinely async) and a DOM_BATCH (an array of maybe-async
// results) share one dispatch function with no separate sync/async branches.
//
// Defense-in-depth: a non-`externally_connectable` `runtime.onMessage` is
// already scoped by the platform to same-extension senders (a hosting page
// cannot reach it without a postMessage bridge, and this extension has none
// today) — but the commands dispatched here drive live page interaction
// (DOM_SYNTH_CLICK, DOM_SUBMIT_POINT) and this content script runs on every
// site the user visits, so `sender.id` is checked explicitly anyway: it costs
// nothing and closes the door before any future bridge could open it.
chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  Promise.resolve(dispatchOne(message)).then(sendResponse);
  return true; // keep the reply channel open — safe even for a synchronous result
});

// manifest.json declares `all_frames: true`, so this EXACT script runs once
// per frame on the page — every ad/tracker/embedded-widget iframe gets its
// own instance, not just the top document. Most of dispatchOne()'s cases
// (RUN/DOM_*/LEARN_*) are legitimately frame-agnostic — they act on
// whichever `document` this particular instance sees, which is exactly the
// mechanism a future cross-origin-frame capture bridge needs (see
// runtime/dom/deep-query.ts's doc comment). resumeIfMidRun() is the one
// exception: it must run ONLY in the top frame. A sub-frame's `document`
// essentially never holds the portal's own confirmation banner, so letting
// every iframe independently run checkSuccess() would spam
// GET_ACTIVE_RUN/RUN_RESULT round trips and risk a sub-frame's spurious
// "not confirmed" reply racing with (and overwriting) the top frame's real
// result.
const isTopFrame = window === window.top;
if (isTopFrame) void resumeIfMidRun();

// Every frame instance — sub-frames too — announces itself so the background
// can build a per-tab frame registry (extension/src/background.ts). This is
// the discovery half of reaching a CROSS-ORIGIN iframe's own DOM: same-origin
// iframes are already fully reachable from the top frame via
// deep-query.ts's `contentDocument` walk, so this only matters for frames a
// cross-origin boundary would otherwise make invisible. No extra permission
// needed — `sender.frameId` is populated by Chrome on every content-script
// message, with no `webNavigation` grant required.
chrome.runtime.sendMessage({ type: 'FRAME_ANNOUNCE', url: location.href, isTop: isTopFrame }).catch(() => undefined);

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
