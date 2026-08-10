// Operator-side DomBridge (§3b). The operator is a PURE content script (§9.1):
// it drives the form with synthetic input from page JS (monitor.ts), so there is
// no chrome.debugger transport here — `debuggerTrustedInput` was removed once the
// synthetic tier was proven on the live portal (Task.md 2026-07-28). This bridge
// is just messages to the content script, which runs the shared monitor's
// rect/option/read/synthetic helpers in the page.

import type { DomBridge, Rect } from '../../shared/runtime/widget-strategies.js';
import type { SubmitProbe } from './monitor/index.js';

// The extension bridge carries one method beyond the shared DomBridge —
// submitPoint — used only by the operator's submit step (the runner never submits).
export function messagingDomBridge(tabId: number): DomBridge & { submitPoint(primary: string): Promise<SubmitProbe> } {
  const call = <T>(type: string, arg?: string): Promise<T> =>
    new Promise((resolve) => chrome.tabs.sendMessage(tabId, { type, arg }, (reply: T) => resolve(reply)));
  return {
    rectOf: (primary) => call<Rect | null>('DOM_RECT_OF', primary),
    // F6: carry the learned contract so the content script scopes to this widget's
    // own option container/rows.
    optionRect: (value, contract) =>
      new Promise((resolve) => chrome.tabs.sendMessage(tabId, { type: 'DOM_OPTION_RECT', arg: value, contract }, (r: Rect | null) => resolve(r))),
    clickOption: (value, contract) =>
      new Promise((resolve) => chrome.tabs.sendMessage(tabId, { type: 'DOM_CLICK_OPTION', arg: value, contract }, (r: boolean) => resolve(r))),
    clearControl: (primary) => call<boolean>('DOM_CLEAR_CONTROL', primary),
    controlPoint: (primary) => call<{ x: number; y: number } | null>('DOM_CONTROL_POINT', primary),
    readControl: (primary) => call<{ value: string; text: string }>('DOM_READ_CONTROL', primary),
    focusedInScope: () => call<boolean>('DOM_FOCUSED_IN_SCOPE'),
    focusControl: (primary) => call<boolean>('DOM_FOCUS_CONTROL', primary),
    submitPoint: (primary) => call<SubmitProbe>('DOM_SUBMIT_POINT', primary),
    selectOptionPoint: (primary, value) =>
      new Promise((resolve) => chrome.tabs.sendMessage(tabId, { type: 'DOM_SELECT_POINT', arg: primary, value }, (reply: { x: number; y: number } | null) => resolve(reply))),
    readSelected: (primary) => call<{ value: string; text: string }>('DOM_READ_SELECTED', primary),
    syntheticClickAt: (x, y) => call<boolean>('DOM_SYNTH_CLICK', `${x},${y}`),
    syntheticType: (text) => call<boolean>('DOM_SYNTH_TYPE', text),
    syntheticKey: (key) => call<boolean>('DOM_SYNTH_KEY', key),
  };
}
