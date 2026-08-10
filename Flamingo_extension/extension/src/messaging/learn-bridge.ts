// LearnBridge — the background→content transport for design-time capture. It
// mirrors the run-time DomBridge (messaging/dom-bridge.ts): every method is a
// message to the content script, which runs the in-page capture routines
// (learn/capture.ts). Keeping capture behind this interface means the structural
// driver and orchestrator are transport-agnostic — the same code could later be
// backed by a CDP session, exactly as the run-time widget strategies are.

import type { RawControl } from '../../../shared/form-model.js';
import type { WidgetObservation } from '../../../shared/widget-contract.js';
import type { DraftRecipe } from '../../../shared/recipe.js';
import type { TriggerDiscovery, DetectedRepeatGroup } from '../learn/capture.js';
import type { FieldValidationProbe, ValidationProbeTarget } from '../learn/validate.js';
import { crossOriginFrames as registeredCrossOriginFrames, sendToFrame } from './frame-registry.js';

export interface FormMeta {
  submitName: string;
  heading: string;
  url: string;
}

export interface ReadBack {
  id: string;
  found: boolean;
  value: string;
}

// A result that couldn't be a true rejection at the CALLER's site — this
// bridge's methods reject on chrome.runtime.lastError (a torn-down content
// script, most often because a probe caused a real page navigation). That's
// correct for most callers (a genuine failure), but the exploration loop's
// mid-probe reads (`formCollapsed`) need to tell "navigation happened" apart
// from every OTHER kind of failure, because a navigation is the single most
// important thing to report to the operator, not silently swallow. The
// `*Checked` variants never reject: they resolve with `navigated: true`
// instead, so the exploration loop's own try/catch can't accidentally
// misfile a navigation as an ordinary "this trigger did nothing" skip.
export interface Checked<T> {
  value: T;
  navigated: boolean;
}

export interface LearnBridge {
  extractControls(): Promise<RawControl[]>;
  formMeta(): Promise<FormMeta>;
  discoverTriggers(): Promise<TriggerDiscovery>;
  visibleDialogCount(): Promise<number>;
  probeObserve(value: string): Promise<WidgetObservation>;
  readBack(draft: DraftRecipe): Promise<ReadBack[]>;
  // Pure observation: is a dropdown/suggestion panel open right now? Used to
  // recognise, by evidence rather than markup guessing, that a just-clicked
  // button is actually a combobox trigger (F4c).
  optionPanelOpen(): Promise<boolean>;
  // Non-rejecting mid-probe reads — see the Checked<T> comment above.
  extractControlsChecked(): Promise<Checked<RawControl[]>>;
  visibleDialogCountChecked(): Promise<Checked<number>>;
  // Repeated-row structures (SAP-style line items) — see
  // learn/capture.ts's detectRepeatGroups() doc comment. Called ONCE, after
  // capture/exploration has settled on a final control set, not on every
  // intermediate extractControls() probe during exploration.
  detectRepeatGroups(): Promise<DetectedRepeatGroup[]>;
  // Cross-origin iframe reach — see messaging/frame-registry.ts's doc
  // comment. Every frame that has announced itself (content.ts's
  // FRAME_ANNOUNCE) and is cross-origin relative to the tab's top frame —
  // i.e. exactly the set runtime/dom/deep-query.ts's contentDocument walk
  // cannot see. Same-origin sub-frames are deliberately excluded here: the
  // top frame's own extractControls()/discoverTriggers() calls already
  // reach them via deep-query.ts, so querying them again would double-count.
  crossOriginFrames(): Promise<Array<{ frameId: number; url: string }>>;
  // extractControls()/discoverTriggers() scoped to ONE specific frame — used
  // only for the cross-origin frames crossOriginFrames() names. Returns an
  // empty/harmless default (never rejects) if that frame has since
  // navigated away or torn down, matching the *Checked variants' posture:
  // a frame going away mid-exploration is a normal event, not a failure.
  extractControlsInFrame(frameId: number): Promise<RawControl[]>;
  discoverTriggersInFrame(frameId: number): Promise<TriggerDiscovery>;
  // Field validation probing (learn/validate.ts's doc comment) — fills a
  // boundary/invalid value per target field, reads native + evidence-based
  // validation signals, restores the original value. Never touches Submit.
  // Best-effort per field; an unresolvable/unprobeable field is just absent
  // from the result, never a hard failure for the whole call.
  probeFieldValidation(targets: ValidationProbeTarget[]): Promise<FieldValidationProbe[]>;
}

export function messagingLearnBridge(tabId: number): LearnBridge {
  const call = <T>(type: string, arg?: string): Promise<T> =>
    new Promise((resolve, reject) =>
      chrome.tabs.sendMessage(tabId, { type, arg }, (reply: T) => {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        resolve(reply);
      }),
    );
  const callChecked = <T>(type: string, fallback: T, arg?: string): Promise<Checked<T>> =>
    new Promise((resolve) =>
      chrome.tabs.sendMessage(tabId, { type, arg }, (reply: T) => {
        if (chrome.runtime.lastError) return resolve({ value: fallback, navigated: true });
        resolve({ value: reply, navigated: false });
      }),
    );
  return {
    extractControls: () => call<RawControl[]>('LEARN_EXTRACT'),
    formMeta: () => call<FormMeta>('LEARN_META'),
    discoverTriggers: () => call<TriggerDiscovery>('LEARN_TRIGGERS'),
    visibleDialogCount: () => call<number>('LEARN_DIALOGS'),
    probeObserve: (value) => call<WidgetObservation>('LEARN_PROBE_OBSERVE', value),
    optionPanelOpen: () => call<boolean>('LEARN_OPTION_PANEL_OPEN'),
    extractControlsChecked: () => callChecked<RawControl[]>('LEARN_EXTRACT', []),
    visibleDialogCountChecked: () => callChecked<number>('LEARN_DIALOGS', 0),
    detectRepeatGroups: () => call<DetectedRepeatGroup[]>('LEARN_DETECT_REPEAT_GROUPS'),
    crossOriginFrames: () => Promise.resolve(registeredCrossOriginFrames(tabId)),
    extractControlsInFrame: (frameId) =>
      sendToFrame(tabId, frameId, { type: 'LEARN_EXTRACT' }).then((reply) => (reply as RawControl[] | null) ?? []),
    discoverTriggersInFrame: (frameId) =>
      sendToFrame(tabId, frameId, { type: 'LEARN_TRIGGERS' }).then(
        (reply) => (reply as TriggerDiscovery | null) ?? { triggers: [], excluded: [] },
      ),
    probeFieldValidation: (targets) =>
      new Promise((resolve) =>
        chrome.tabs.sendMessage(tabId, { type: 'LEARN_PROBE_VALIDATION', targets }, (reply: FieldValidationProbe[]) => {
          if (chrome.runtime.lastError) return resolve([]); // a torn-down script mid-probe — best-effort, never a hard failure
          resolve(reply ?? []);
        }),
      ),
    readBack: (draft) =>
      new Promise((resolve, reject) =>
        chrome.tabs.sendMessage(tabId, { type: 'LEARN_READBACK', draft }, (reply: ReadBack[]) => {
          if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
          resolve(reply);
        }),
      ),
  };
}
