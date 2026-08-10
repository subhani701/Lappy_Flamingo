// Operator-side DomBridge (§3b) — messaging/dom-bridge.ts. The operator is a PURE
// content script (§9.1): it drives the form with synthetic input from page JS
// (runtime/monitor.ts), so there is
// no chrome.debugger transport here — `debuggerTrustedInput` was removed once the
// synthetic tier was proven on the live portal (Task.md 2026-07-28). This bridge
// is just messages to the content script, which runs the shared monitor's
// rect/option/read/synthetic helpers in the page.

import type { DomBridge, Rect } from '../../../shared/widget-strategies.js';
import type { SubmitProbe } from '../runtime/monitor.js';

// The extension bridge carries two methods beyond the shared DomBridge: submitPoint
// (operator submit) and setNativeSelect (design-time exploration of <select> branches).
// setMultiSelect (select-many's native <select multiple> path) IS part of the
// shared DomBridge (optional there) — implemented here like every other method.
export function messagingDomBridge(tabId: number): DomBridge & {
  submitPoint(primary: string): Promise<SubmitProbe>;
  setNativeSelect(primary: string, value: string): Promise<boolean>;
  dismissOverlays(): Promise<boolean>;
  dialogCount(): Promise<number>;
  closeStrayDialog(protectSelector?: string): Promise<boolean>;
  // resolve-then-click in one round trip — see monitor.ts's clickLocator().
  clickLocator(primary: string): Promise<boolean>;
  // An ordered batch of ops, dispatched by the content script in one round
  // trip (content.ts's DOM_BATCH case) instead of one message per op.
  batch(ops: Array<Record<string, unknown>>): Promise<unknown[]>;
} {
  // One sender for every method. Always reads chrome.runtime.lastError (so a message
  // to a navigated/closed tab doesn't spam "Unchecked runtime.lastError" in the
  // console) and resolves with the reply, or a safe default when the tab is gone.
  const sm = <T>(message: Record<string, unknown>, fallback: T): Promise<T> =>
    new Promise((resolve) =>
      chrome.tabs.sendMessage(tabId, message, (reply: T) => {
        void chrome.runtime.lastError; // touch it → marks handled
        resolve(reply ?? fallback);
      }),
    );
  const call = <T>(type: string, arg?: string): Promise<T> => sm<T>({ type, arg }, null as unknown as T);
  return {
    rectOf: (primary, scope) => sm<Rect | null>({ type: 'DOM_RECT_OF', arg: primary, scope }, null),
    // F6: carry the learned contract so the content script scopes to this widget's
    // own option container/rows.
    optionRect: (value, contract) => sm<Rect | null>({ type: 'DOM_OPTION_RECT', arg: value, contract }, null),
    clickOption: (value, contract) => sm<boolean>({ type: 'DOM_CLICK_OPTION', arg: value, contract }, false),
    pickFirstOption: (contract) => sm<string>({ type: 'DOM_PICK_FIRST_OPTION', contract }, ''),
    clearControl: (primary, scope) => sm<boolean>({ type: 'DOM_CLEAR_CONTROL', arg: primary, scope }, false),
    controlPoint: (primary, scope) => sm<{ x: number; y: number } | null>({ type: 'DOM_CONTROL_POINT', arg: primary, scope }, null),
    readControl: (primary, scope) => sm<{ value: string; text: string }>({ type: 'DOM_READ_CONTROL', arg: primary, scope }, { value: '', text: '' }),
    focusedInScope: (scope) => sm<boolean>({ type: 'DOM_FOCUSED_IN_SCOPE', scope }, false),
    focusControl: (primary, scope) => sm<boolean>({ type: 'DOM_FOCUS_CONTROL', arg: primary, scope }, false),
    submitPoint: (primary) => call<SubmitProbe>('DOM_SUBMIT_POINT', primary),
    setNativeSelect: (primary, value) => sm<boolean>({ type: 'DOM_SET_SELECT', arg: primary, value }, false),
    setMultiSelect: (primary, values, scope) => sm<boolean>({ type: 'DOM_SET_MULTI_SELECT', arg: primary, values, scope }, false),
    fillOtpGroup: (primary, value, scope) => sm<boolean>({ type: 'DOM_FILL_OTP_GROUP', arg: primary, value, scope }, false),
    readOtpGroup: (primary, scope) => sm<string>({ type: 'DOM_READ_OTP_GROUP', arg: primary, scope }, ''),
    dismissOverlays: () => sm<boolean>({ type: 'DOM_DISMISS_OVERLAYS' }, false),
    dialogCount: () => sm<number>({ type: 'DOM_DIALOG_COUNT' }, 0),
    closeStrayDialog: (protectSelector) => sm<boolean>({ type: 'DOM_CLOSE_STRAY_DIALOG', arg: protectSelector }, false),
    selectOptionPoint: (primary, value, scope) => sm<{ x: number; y: number } | null>({ type: 'DOM_SELECT_POINT', arg: primary, value, scope }, null),
    selectAnyOptionPoint: (primary, scope) => sm<{ x: number; y: number } | null>({ type: 'DOM_SELECT_ANY_POINT', arg: primary, scope }, null),
    readSelected: (primary, scope) => sm<{ value: string; text: string }>({ type: 'DOM_READ_SELECTED', arg: primary, scope }, { value: '', text: '' }),
    syntheticClickAt: (x, y) => sm<boolean>({ type: 'DOM_SYNTH_CLICK', arg: `${x},${y}` }, false),
    syntheticType: (text) => sm<boolean>({ type: 'DOM_SYNTH_TYPE', arg: text }, false),
    syntheticKey: (key) => sm<boolean>({ type: 'DOM_SYNTH_KEY', arg: key }, false),
    clickLocator: (primary) => sm<boolean>({ type: 'DOM_CLICK_LOCATOR', arg: primary }, false),
    batch: (ops) => sm<unknown[]>({ type: 'DOM_BATCH', ops }, []),
    countRowContainers: (rowLocator) => sm<number>({ type: 'DOM_COUNT_ROW_CONTAINERS', rowLocator }, 0),
  };
}
