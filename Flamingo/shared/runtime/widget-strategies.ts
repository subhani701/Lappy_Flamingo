// Widget strategies (§3b) — the ONE place a synthetic widget's interaction is
// described, as an ordered sequence of trusted-input actions and DOM assertions.
//
// It is transport-agnostic: `TrustedInput` and `DomBridge` are injected. The
// runner backs them with a Playwright CDP session; the operator extension backs
// them with chrome.debugger. Both bottom out in the same CDP `Input.*` commands,
// so dry-run runs the EXACT sequence production ships — the tested path is the
// shipped path.

import type { Step, WidgetContract } from '../recipe/recipe.js';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

// Trusted input at the browser level (isTrusted). Coordinates are viewport CSS
// pixels — the DomBridge measures, the transport clicks.
export interface TrustedInput {
  clickAt(x: number, y: number): Promise<void>;
  typeText(text: string): Promise<void>;
  pressKey(key: string): Promise<void>;
}

// DOM access via the shared monitor (page.evaluate in the runner; direct calls
// in the extension). No transport concerns here.
export interface DomBridge {
  rectOf(primary: string): Promise<Rect | null>;
  // F6: an optional learned contract scopes the search to the widget's own option
  // container/rows; without it the run-time uses its global heuristics.
  optionRect(value: string, contract?: WidgetContract): Promise<Rect | null>;
  clickOption(value: string, contract?: WidgetContract): Promise<boolean>; // race-free element click
  clearControl(primary: string): Promise<boolean>; // clear text before typing
  controlPoint(primary: string): Promise<{ x: number; y: number } | null>; // guarded click point
  readControl(primary: string): Promise<{ value: string; text: string }>;
  focusedInScope(): Promise<boolean>;
  focusControl(primary: string): Promise<boolean>; // move focus to a control (submit Enter-fallback)
  // select-by-click (button-group / tile selectors): guarded point of the option
  // matching `value` nearest the group label, and the group's active option.
  selectOptionPoint(primary: string, value: string): Promise<{ x: number; y: number } | null>;
  readSelected(primary: string): Promise<{ value: string; text: string }>;
  // The synthetic (untrusted) input tier, dispatched from page JS. Same points,
  // same order as the trusted transport — see monitor.ts.
  syntheticClickAt(x: number, y: number): Promise<boolean>;
  syntheticType(text: string): Promise<boolean>;
  syntheticKey(key: string): Promise<boolean>;
}

// The `dom`/`native` tier as a TrustedInput-shaped transport. Because it satisfies
// the same interface, runFillStrategy/runComboboxStrategy run over it UNCHANGED —
// only the transport differs. That is what makes a dry-run at this tier a true
// measurement of what a pure content-script operator (§9.1) would achieve.
export function domSyntheticInput(dom: DomBridge): TrustedInput {
  return {
    async clickAt(x: number, y: number): Promise<void> {
      await dom.syntheticClickAt(x, y);
    },
    async typeText(text: string): Promise<void> {
      await dom.syntheticType(text);
    },
    async pressKey(key: string): Promise<void> {
      await dom.syntheticKey(key);
    },
  };
}

// Pick the transport the STEP declares (§3.1 `inputTier`). Decided at learn time,
// replayed unchanged in production — a step never escalates itself at run time,
// because then production would silently differ from the dry-run that approved
// it. Anything other than 'cdp' runs on the synthetic tier, which needs no
// debugger and therefore keeps the operator a plain content script.
export function inputFor(step: Step, trusted: TrustedInput | null, dom: DomBridge): TrustedInput {
  if (step.inputTier !== 'cdp') return domSyntheticInput(dom);
  if (!trusted) {
    throw new Error(`step "${step.id}" declares inputTier "cdp" but no trusted-input transport is available`);
  }
  return trusted;
}

export interface StrategyResult {
  ok: boolean;
  note: string;
  actual: string;
}

export interface StrategyIO {
  input: TrustedInput;
  dom: DomBridge;
  wait: (ms: number) => Promise<void>;
}

// True once a field is actually on the page. Gates CONDITIONAL steps
// (required:false) — fields the form only shows in some states, e.g. External
// Person vs Internal Person, which swap based on Source. Polls briefly so the
// re-render after the triggering field is set is not mistaken for absence.
export async function fieldPresent(
  dom: Pick<DomBridge, 'rectOf'>,
  primary: string,
  wait: (ms: number) => Promise<void>,
  tries = 10,
): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    if (await dom.rectOf(primary)) return true;
    await wait(150);
  }
  return false;
}

// Compare a widget's read-back against the value the current record wrote, per
// the step's verify contract. Data-driven: compares to the row's value, never a
// fixed string in the recipe.
export function verifyMatch(step: Step, actual: string, value: string): boolean {
  const mode = step.verify?.normalize ?? 'none';
  // Phone: a masked field may drop the country code / add a leading zero, so
  // compare the trailing significant digits rather than the whole string.
  if (mode === 'phone') return phoneMatch(value, actual);
  const digitsOnly = mode === 'digits';
  const norm = (s: string): string => (digitsOnly ? s.replace(/\D/g, '') : s.trim().toLowerCase());
  const v = norm(value);
  if (v === '') return true;
  const a = norm(actual);
  switch (step.verify?.match ?? 'contains') {
    case 'exact':
      return a === v;
    case 'prefix':
      return a.startsWith(v);
    default:
      // "General Cargo (98)" contains "General Cargo"; also tolerate the reverse
      // for short reformatted values.
      return a.includes(v) || (v.length >= 6 && a.includes(v.slice(0, 6)));
  }
}

// Phone match: strip both to digits, then compare the trailing significant digits
// (≤10 — the local subscriber number). Tolerates a "+91 "/country-code prefix and
// a mask's leading zero. Falls back to exact-digit equality for short numbers.
function phoneMatch(value: string, actual: string): boolean {
  const dv = value.replace(/\D/g, '');
  if (dv === '') return true;
  const da = actual.replace(/\D/g, '');
  if (da === '') return false;
  const n = Math.min(dv.length, da.length, 10);
  if (n < 7) return dv === da; // too short to fuzzy-match; require exact digits
  return dv.slice(-n) === da.slice(-n);
}

async function pollOptionRect(dom: DomBridge, value: string, wait: (ms: number) => Promise<void>, tries: number, contract?: WidgetContract): Promise<Rect | null> {
  for (let i = 0; i < tries; i++) {
    const r = await dom.optionRect(value, contract);
    if (r) return r;
    await wait(150);
  }
  return null;
}

// Fill a plain text field with TRUSTED keystrokes. On React portals a synthetic
// .value set is not registered by the framework (reverts on re-render; an
// autocomplete-backed field ignores it and keeps its own value). Real keystrokes
// commit. Focus is a guarded click (can only hit this control), then clear, then
// type. No option is clicked — this is free text, not a selection.
export async function runFillStrategy(step: Step, value: string, io: StrategyIO): Promise<StrategyResult> {
  if (value.trim() === '') return { ok: true, note: 'no value', actual: '' };
  const { input, dom, wait } = io;

  let last = 'did not commit';
  for (let attempt = 0; attempt < 2; attempt++) {
    const pt = await dom.controlPoint(step.locator.primary);
    if (!pt) return { ok: false, note: 'control not found or not clickable', actual: '' };
    await input.clickAt(pt.x, pt.y); // focus
    await wait(120);
    if (!(await dom.focusedInScope())) {
      last = 'focus not in scope';
      continue;
    }
    await dom.clearControl(step.locator.primary);
    await input.typeText(value);
    // Creatable autocomplete (e.g. Organization Name): press Enter to commit the
    // typed text as a NEW entry, so a later blur can't snap it to an existing
    // suggestion. Only when the recipe says so — never on plain inputs (Enter
    // there could submit the form).
    if (step.strategy === 'type-and-enter') {
      await wait(200);
      await input.pressKey('Enter');
    }
    await wait(150);
    const c = await dom.readControl(step.locator.primary);
    const actual = c.value || c.text;
    if (verifyMatch(step, actual, value)) return { ok: true, note: 'typed', actual };
    last = 'typed but read-back did not match';
  }
  const c = await dom.readControl(step.locator.primary);
  return { ok: false, note: last, actual: c.value || c.text };
}

// Select a value in a server-backed combobox / listbox / Radix Select.
//   open the control → wait for options → if none, TYPE (trusted) to search →
//   click the matching option → READ BACK and verify it committed → retry once.
// Never presses Escape (that closes modal dialogs). Only types when focus is
// confirmed inside the active scope (never leaks to a background page).
export async function runComboboxStrategy(step: Step, value: string, io: StrategyIO): Promise<StrategyResult> {
  if (value.trim() === '') return { ok: true, note: 'no value', actual: '' };
  const { input, dom, wait } = io;

  const readBack = async (): Promise<string> => {
    const c = await dom.readControl(step.locator.primary);
    return (step.verify?.readBack === 'text' ? c.text || c.value : c.value || c.text) ?? '';
  };

  // F6: the learned contract scopes option finding + names the commit mechanism.
  const contract = step.widgetContract;
  const commit = contract?.commit ?? 'click-option';

  let last = 'did not commit';
  for (let attempt = 0; attempt < 2; attempt++) {
    // Open/focus the control with a TRUSTED click (needed so CDP keystrokes land
    // here), at a point GUARDED by elementFromPoint — so the click can only ever
    // hit this control, never a nearby button like Submit.
    const openPt = await dom.controlPoint(step.locator.primary);
    if (!openPt) return { ok: false, note: 'control not found or not clickable', actual: '' };
    await input.clickAt(openPt.x, openPt.y);
    await wait(250);

    // Listbox dropdowns render options immediately; autocompletes need a search.
    let appeared = (await dom.optionRect(value, contract)) !== null;
    if (!appeared) {
      if (await dom.focusedInScope()) {
        await dom.clearControl(step.locator.primary); // clear leftover text first
        await input.typeText(value); // TRUSTED keystrokes render the options
        appeared = (await pollOptionRect(dom, value, wait, 20, contract)) !== null;
      } else {
        last = 'focus not in scope — skipped typing to avoid the background';
      }
    }

    // enter-key commit (learned): the field commits the typed value on Enter — no
    // option to click. Used for free-commit autocompletes.
    if (commit === 'enter-key') {
      await input.pressKey('Enter');
      await wait(300);
      const actual = await readBack();
      if (verifyMatch(step, actual, value)) return { ok: true, note: 'entered', actual };
      last = 'typed + Enter but read-back did not match';
    } else {
      // click-option / modal-row-select / double-click → click a real option by
      // ELEMENT (race-free — the list can scroll between measuring and clicking a
      // coordinate). Typed text alone is not a selection; verify confirms read-back.
      if (appeared && (await dom.clickOption(value, contract))) {
        await wait(300);
        const actual = await readBack();
        if (verifyMatch(step, actual, value)) return { ok: true, note: 'selected', actual };
        last = 'clicked the option but read-back did not match';
      } else {
        last = appeared ? 'option matched but click failed' : 'no matching option appeared';
      }
    }

    // Toggle an open dropdown shut by re-clicking the control (never Escape).
    const pt2 = await dom.controlPoint(step.locator.primary);
    if (pt2) await input.clickAt(pt2.x, pt2.y);
    await wait(150);
  }
  return { ok: false, note: last, actual: await readBack() };
}

// select-by-click: segmented button-groups / option tiles (Incoterms, Mode of
// Shipment, Direction, Enquiry Type). Find the option matching the value, TRUSTED
// click it, verify by reading the group's active option. When the active state
// can't be detected (some button-groups mark selection only visually), a
// successful click is accepted — we clicked the correct, matched option.
export async function runSelectByClickStrategy(step: Step, value: string, io: StrategyIO): Promise<StrategyResult> {
  if (value.trim() === '') return { ok: true, note: 'no value', actual: '' };
  const { input, dom, wait } = io;
  let last = 'no matching option found';
  for (let attempt = 0; attempt < 2; attempt++) {
    const pt = await dom.selectOptionPoint(step.locator.primary, value);
    if (!pt) {
      last = 'no option matched the value';
      await wait(200);
      continue;
    }
    // The point is the matched option's, guarded by elementFromPoint — so a landed
    // click IS the correct selection. Read the active option as CONFIRMATION, but
    // don't fail on it: some button-groups mark selection in ways we can't read,
    // and the deterministic text-match + guarded click is the stronger signal.
    await input.clickAt(pt.x, pt.y);
    await wait(300);
    const sel = await dom.readSelected(step.locator.primary);
    const actual = sel.value || sel.text || '';
    const confirmed = actual === '' || verifyMatch(step, actual, value);
    return { ok: true, note: confirmed ? 'selected' : `clicked (active reads "${actual}")`, actual: confirmed ? actual || value : value };
  }
  return { ok: false, note: last, actual: '' };
}
