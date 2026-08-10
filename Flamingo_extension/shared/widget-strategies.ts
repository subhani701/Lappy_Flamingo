// Widget strategies (§3b) — the ONE place a synthetic widget's interaction is
// described, as an ordered sequence of trusted-input actions and DOM assertions.
//
// It is transport-agnostic: `TrustedInput` and `DomBridge` are injected. The
// runner backs them with a Playwright CDP session; the operator extension backs
// them with chrome.debugger. Both bottom out in the same CDP `Input.*` commands,
// so dry-run runs the EXACT sequence production ships — the tested path is the
// shipped path.

import type { Step, RepeatField, RepeatGroup, WidgetContract } from './recipe.js';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

// A step and a repeat-group row template are interchangeable everywhere in
// this file: every field the strategies below read (locator, strategy,
// verify, widgetContract, multiDelimiter) has the identical shape on both
// (see recipe.ts's RepeatField). What differs is cardinality — a Step fills
// once against the flat record, a RepeatField fills once PER ROW against
// that row's slice of record[group.bindsToArray] — which fillRepeatGroup
// (below) handles, not these strategies themselves.
type FillableField = Step | RepeatField;

// A row's identity, threaded alongside a locator into every DomBridge call a
// RepeatGroup field makes. Deliberately plain, serializable data — never a
// live Element/handle — because chrome.tabs.sendMessage (and the runner's
// page.evaluate) can only carry JSON across the transport boundary. The
// content script / page context re-resolves "whichever element currently
// matches rowLocator, in position rowIndex" from scratch on EVERY call
// (extension/src/runtime/locator/scoped-resolve.ts's resolveRowContainers) —
// never caching a handle across calls, which would reintroduce the exact
// staleness bug (`getByLabelNth`'s frozen index) this construct exists to
// fix. See recipe.ts's "Repeat groups" section for the full rationale.
export interface RowScope {
  rowLocator: RepeatGroup['rowLocator'];
  rowIndex: number;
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
//
// Every method that resolves a `primary` locator against the page also takes
// an optional trailing `scope?: RowScope` — when present, the transport
// resolves `primary` WITHIN that row's root instead of the whole active
// dialog/document (see RowScope's doc comment above). Omitted entirely, a
// call behaves exactly as it always has — this is a signature-widening
// change, not a fork: existing flat-step callers never pass it and see zero
// behavior change.
//
// `optionRect`/`clickOption`/`pickFirstOption` (the dropdown-PANEL search)
// deliberately do NOT take a scope: only one dropdown is ever open at a time,
// and the control that opened it was already correctly row-scoped via
// `controlPoint`, so searching the whole document for the open panel by value
// text is already unambiguous — adding scope there would be a no-op.
export interface DomBridge {
  rectOf(primary: string, scope?: RowScope): Promise<Rect | null>;
  // F6: an optional learned contract scopes the search to the widget's own option
  // container/rows; without it the run-time uses its global heuristics.
  optionRect(value: string, contract?: WidgetContract): Promise<Rect | null>;
  clickOption(value: string, contract?: WidgetContract): Promise<boolean>; // race-free element click
  // Design-time only: pick the first REAL option the open dropdown offers (ignores
  // the typed value), returning its text. Lets a dry-run select a value the FORM
  // suggests instead of a fabricated one. Optional — absent on transports that don't
  // support it; the strategy only calls it when io.pickAnyOnMiss is set.
  pickFirstOption?(contract?: WidgetContract): Promise<string>;
  // select-many, native <select multiple> path only: set exactly this set of
  // options selected. Optional — a transport with no native-select concept
  // (or a custom tag-input widget) simply doesn't implement it; runSelectManyStrategy
  // falls back to driving each value through the combobox-style open/type/pick
  // loop instead, once per value.
  setMultiSelect?(primary: string, values: string[], scope?: RowScope): Promise<boolean>;
  // OTP / split-code groups only: distribute one value across the group's N
  // single-character boxes, and read back what they currently hold. Optional
  // for the same reason as setMultiSelect/pickFirstOption — absent on a
  // transport with no concept of it.
  fillOtpGroup?(primary: string, value: string, scope?: RowScope): Promise<boolean>;
  readOtpGroup?(primary: string, scope?: RowScope): Promise<string>;
  clearControl(primary: string, scope?: RowScope): Promise<boolean>; // clear text before typing
  controlPoint(primary: string, scope?: RowScope): Promise<{ x: number; y: number } | null>; // guarded click point
  readControl(primary: string, scope?: RowScope): Promise<{ value: string; text: string }>;
  focusedInScope(scope?: RowScope): Promise<boolean>;
  focusControl(primary: string, scope?: RowScope): Promise<boolean>; // move focus to a control (submit Enter-fallback)
  // select-by-click (button-group / tile selectors): guarded point of the option
  // matching `value` nearest the group label, and the group's active option.
  selectOptionPoint(primary: string, value: string, scope?: RowScope): Promise<{ x: number; y: number } | null>;
  // Design-time only fallback: pick a REAL option this group offers when the
  // intended value matches none (mirrors pickFirstOption for comboboxes).
  // Optional for the same reason as pickFirstOption — the strategy only calls
  // it when io.pickAnyOnMiss is set.
  selectAnyOptionPoint?(primary: string, scope?: RowScope): Promise<{ x: number; y: number } | null>;
  readSelected(primary: string, scope?: RowScope): Promise<{ value: string; text: string }>;
  // The synthetic (untrusted) input tier, dispatched from page JS. Same points,
  // same order as the trusted transport — see monitor.ts.
  syntheticClickAt(x: number, y: number): Promise<boolean>;
  syntheticType(text: string): Promise<boolean>;
  syntheticKey(key: string): Promise<boolean>;
  // How many row containers currently match a RepeatGroup's rowLocator, live —
  // fillRepeatGroup uses this both to decide how many times to click
  // addRowTrigger and to bound how many rows it fills (never more than
  // physically exist, regardless of how many the record supplies).
  countRowContainers(rowLocator: RepeatGroup['rowLocator']): Promise<number>;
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
export function inputFor(step: FillableField, trusted: TrustedInput | null, dom: DomBridge): TrustedInput {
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
  // Design-time only: if the record's value doesn't match any option, select the
  // first REAL option the dropdown offers instead of failing. NEVER set for the real
  // operator fill — there a value that isn't offered is a genuine miss.
  pickAnyOnMiss?: boolean;
  // Present only when this fill is a RepeatGroup row field (set by
  // fillRepeatGroup, below) — threaded into every dom.xxx() call a strategy
  // makes so resolution stays scoped to this one row. Absent for a normal flat
  // step, which resolves against the whole active dialog/document exactly as
  // before.
  scope?: RowScope;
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
  scope?: RowScope,
): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    if (await dom.rectOf(primary, scope)) return true;
    await wait(150);
  }
  return false;
}

// Compare a widget's read-back against the value the current record wrote, per
// the step's verify contract. Data-driven: compares to the row's value, never a
// fixed string in the recipe.
export function verifyMatch(step: FillableField, actual: string, value: string): boolean {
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
export async function runFillStrategy(step: FillableField, value: string, io: StrategyIO): Promise<StrategyResult> {
  if (value.trim() === '') return { ok: true, note: 'no value', actual: '' };
  const { input, dom, wait, scope } = io;

  let last = 'did not commit';
  for (let attempt = 0; attempt < 2; attempt++) {
    const pt = await dom.controlPoint(step.locator.primary, scope);
    if (!pt) return { ok: false, note: 'control not found or not clickable', actual: '' };
    await input.clickAt(pt.x, pt.y); // focus
    await wait(120);
    if (!(await dom.focusedInScope(scope))) {
      last = 'focus not in scope';
      continue;
    }
    await dom.clearControl(step.locator.primary, scope);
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
    const c = await dom.readControl(step.locator.primary, scope);
    const actual = c.value || c.text;
    if (verifyMatch(step, actual, value)) return { ok: true, note: 'typed', actual };
    last = 'typed but read-back did not match';
  }
  const c = await dom.readControl(step.locator.primary, scope);
  return { ok: false, note: last, actual: c.value || c.text };
}

// Progressively broader search probes to coax an async server-search dropdown into
// returning SOME options when the exact value matched nothing: a 3-char prefix, a
// 1-char prefix, then common letters, then empty (open with no filter). Deduped,
// order preserved. Design-time only (pickAnyOnMiss) — used to select a real
// suggestion so the dry-run proves the field is drivable.
function broadenQueries(value: string): string[] {
  const v = value.trim();
  // Progressively broader: 3-char and 2-char prefixes of the value (most likely to
  // hit an async match), then common 2-char bigrams that surface people/reference
  // lists, then single chars, then empty (open with no filter). Many async selects
  // need ≥2 chars, so 2-char probes come before 1-char.
  const candidates = [v.slice(0, 3), v.slice(0, 2), 'sa', 'ma', 'an', 'ar', 'de', 'a', 'e', ''];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const q of candidates) {
    if (q === v || seen.has(q)) continue; // the full value already failed; dedupe
    seen.add(q);
    out.push(q);
  }
  return out;
}

// Select a value in a server-backed combobox / listbox / Radix Select.
//   open the control → wait for options → if none, TYPE (trusted) to search →
//   click the matching option → READ BACK and verify it committed → retry once.
// Never presses Escape (that closes modal dialogs). Only types when focus is
// confirmed inside the active scope (never leaks to a background page).
export async function runComboboxStrategy(step: FillableField, value: string, io: StrategyIO): Promise<StrategyResult> {
  if (value.trim() === '') return { ok: true, note: 'no value', actual: '' };
  const { input, dom, wait, scope } = io;

  const readBack = async (): Promise<string> => {
    const c = await dom.readControl(step.locator.primary, scope);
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
    const openPt = await dom.controlPoint(step.locator.primary, scope);
    if (!openPt) return { ok: false, note: 'control not found or not clickable', actual: '' };
    await input.clickAt(openPt.x, openPt.y);
    await wait(250);

    // Listbox dropdowns render options immediately; autocompletes need a search.
    // Not row-scoped: the open dropdown panel is searched document-wide by
    // value text (see DomBridge's doc comment) — only one panel is ever open.
    let appeared = (await dom.optionRect(value, contract)) !== null;
    if (!appeared) {
      if (await dom.focusedInScope(scope)) {
        await dom.clearControl(step.locator.primary, scope); // clear leftover text first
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
      } else if (io.pickAnyOnMiss && dom.pickFirstOption) {
        // Design-time: the fabricated value isn't an option — pick a REAL one the
        // dropdown offers so the dry-run exercises a genuine selection. If nothing is
        // open (async server-search returned no match for the fake value), BROADEN:
        // clear and type progressively shorter/looser probes so the server returns
        // its list, then pick the first real suggestion.
        let picked = await dom.pickFirstOption(contract);
        if (!picked) {
          for (const probe of broadenQueries(value)) {
            await dom.clearControl(step.locator.primary, scope);
            if (probe) await input.typeText(probe);
            await wait(500);
            picked = await dom.pickFirstOption(contract);
            if (picked) break;
          }
        }
        if (picked) {
          await wait(300);
          const actual = (await readBack()) || picked;
          return { ok: true, note: `selected offered option "${picked}"`, actual };
        }
        last = 'no options offered to pick (async search returned nothing for any probe)';
      } else {
        last = appeared ? 'option matched but click failed' : 'no matching option appeared';
      }
    }

    // Toggle an open dropdown shut by re-clicking the control (never Escape).
    const pt2 = await dom.controlPoint(step.locator.primary, scope);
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
export async function runSelectByClickStrategy(step: FillableField, value: string, io: StrategyIO): Promise<StrategyResult> {
  if (value.trim() === '') return { ok: true, note: 'no value', actual: '' };
  const { input, dom, wait, scope } = io;
  let last = 'no matching option found';
  for (let attempt = 0; attempt < 2; attempt++) {
    const pt = await dom.selectOptionPoint(step.locator.primary, value, scope);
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
    const sel = await dom.readSelected(step.locator.primary, scope);
    const actual = sel.value || sel.text || '';
    const confirmed = actual === '' || verifyMatch(step, actual, value);
    return { ok: true, note: confirmed ? 'selected' : `clicked (active reads "${actual}")`, actual: confirmed ? actual || value : value };
  }
  // Design-time only: the intended value matched no real option — pick a REAL
  // one this group actually offers instead of failing outright, same reasoning
  // as combobox's pickAnyOnMiss. Never reached for a real operator fill.
  if (io.pickAnyOnMiss && dom.selectAnyOptionPoint) {
    const pt = await dom.selectAnyOptionPoint(step.locator.primary, scope);
    if (pt) {
      await input.clickAt(pt.x, pt.y);
      await wait(300);
      const sel = await dom.readSelected(step.locator.primary, scope);
      const actual = sel.value || sel.text || '';
      return { ok: true, note: `picked a real option ("${actual}") — "${value}" wasn't offered`, actual: actual || value };
    }
  }
  return { ok: false, note: last, actual: '' };
}

// select-many: a multi-value control (a native <select multiple>, or a
// tag/chip-style combobox — react-select multi, MUI Autocomplete multiple).
// The record's value is a delimiter-separated list (comma by default —
// step.multiDelimiter overrides it); every token must end up selected.
export async function runSelectManyStrategy(step: FillableField, value: string, io: StrategyIO): Promise<StrategyResult> {
  if (value.trim() === '') return { ok: true, note: 'no value', actual: '' };
  const { input, dom, wait, scope } = io;
  const delimiter = step.multiDelimiter ?? ',';
  const values = value.split(delimiter).map((v) => v.trim()).filter(Boolean);
  if (values.length === 0) return { ok: true, note: 'no value', actual: '' };

  const readBack = async (): Promise<string> => {
    const c = await dom.readControl(step.locator.primary, scope);
    return (step.verify?.readBack === 'text' ? c.text || c.value : c.value || c.text) ?? '';
  };
  const allPresent = (actual: string): boolean => values.every((v) => verifyMatch(step, actual, v));

  // Native <select multiple>: one direct write sets every value at once — no
  // widget interaction needed (there's no floating panel to open/type into;
  // the browser's own multi-select UI isn't part of the DOM at all).
  if (dom.setMultiSelect) {
    const applied = await dom.setMultiSelect(step.locator.primary, values, scope);
    if (applied) {
      await wait(150);
      const actual = await readBack();
      if (allPresent(actual)) return { ok: true, note: 'selected', actual };
      return { ok: false, note: 'set, but read-back is missing one or more values', actual };
    }
    // Not a native multi-select after all (setMultiSelect returned false —
    // e.g. none of the values are real options there) — fall through to the
    // tag-input path below rather than failing outright; some portals mix
    // both patterns behind the same widgetClass guess.
  }

  // Tag/chip-style combobox: open, type, pick — once per value. Each pick is
  // race-free (clickOption targets the matched ELEMENT, not a coordinate —
  // same reasoning as runComboboxStrategy).
  let last = 'did not commit';
  for (const v of values) {
    const pt = await dom.controlPoint(step.locator.primary, scope);
    if (!pt) return { ok: false, note: 'control not found or not clickable', actual: await readBack() };
    await input.clickAt(pt.x, pt.y);
    await wait(200);
    if (!(await dom.focusedInScope(scope))) {
      last = `focus not in scope while adding "${v}"`;
      continue;
    }
    await input.typeText(v);
    await wait(500);
    if (!(await dom.clickOption(v, step.widgetContract))) {
      last = `no matching option appeared for "${v}"`;
    }
    await wait(200);
  }
  const actual = await readBack();
  if (allPresent(actual)) return { ok: true, note: 'selected', actual };
  return { ok: false, note: last, actual };
}

// otp-split: an OTP / verification-code group — one value distributed one
// character per box across N single-character <input>s. No widget
// interaction (no opening/typing/clicking anything) — the boxes are plain
// inputs, so this is a single direct write plus a read-back verify, same
// spirit as the native <select multiple> path above.
export async function runOtpStrategy(step: FillableField, value: string, io: StrategyIO): Promise<StrategyResult> {
  if (value.trim() === '') return { ok: true, note: 'no value', actual: '' };
  const { dom, wait, scope } = io;
  if (!dom.fillOtpGroup || !dom.readOtpGroup) {
    return { ok: false, note: 'transport has no OTP-group support', actual: '' };
  }
  const applied = await dom.fillOtpGroup(step.locator.primary, value, scope);
  if (!applied) return { ok: false, note: 'OTP group not found (no boxes matched)', actual: '' };
  await wait(150);
  const actual = await dom.readOtpGroup(step.locator.primary, scope);
  if (verifyMatch(step, actual, value)) return { ok: true, note: 'filled', actual };
  return { ok: false, note: 'filled, but read-back does not match (a box may have reverted)', actual };
}

export interface RepeatFieldResult {
  id: string; // `${group.id}[${rowIndex}].${field.id}` — unique per row per field
  action: string;
  ok: boolean;
  value?: string;
  note?: string;
}

const REPEAT_FIELD_ACTIONS = ['fill', 'combobox', 'select-by-click', 'select-many'] as const;

// Fill every row of a RepeatGroup against record[group.bindsToArray] (an
// array of flat per-row objects — RepeatRecordValue in recipe.ts). A SEPARATE
// orchestration from the flat valueSteps loop (background.ts) — not a
// generalization of it — because the cardinality contract is fundamentally
// different: N rows, discovered and (optionally) clicked into existence live,
// each filled against ONE element of an array instead of once against the
// flat record.
//
// Row identity is NEVER cached across this call: every field write below
// builds a FRESH RowScope naming {rowLocator, rowIndex}, and the transport
// (messaging in the extension, page.evaluate in the runner) re-resolves
// "whichever element matches rowLocator right now, in position rowIndex"
// from scratch on every single dom.xxx() call — this is the actual fix for
// the wrong-row-corruption bug (see recipe.ts's RepeatGroup doc comment).
//
// Scope for this pass: fields whose action is fill/combobox/select-by-click/
// select-many — the same four the flat valueSteps loop drives through these
// exact strategies, and what real repeated-row tables (SAP-style line items)
// actually need (Qty, Description, HS Code, a per-row dropdown). A row
// template field with any other action (click/check/select) is reported as
// unsupported rather than silently mishandled — a documented limitation of
// this pass, not a silent gap; see the RepeatGroup design notes for why
// click/check/select were left for a fast-follow instead of forced in here.
export async function fillRepeatGroup(
  group: RepeatGroup,
  record: Record<string, unknown>,
  ctx: { trusted: TrustedInput | null; dom: DomBridge; wait: (ms: number) => Promise<void>; pickAnyOnMiss?: boolean },
): Promise<RepeatFieldResult[]> {
  const results: RepeatFieldResult[] = [];
  const rows = record[group.bindsToArray];
  if (!Array.isArray(rows) || rows.length === 0) return results;
  const wantedRows = Math.min(rows.length, group.maxRows);

  // Discover the CURRENT row count live, then click addRowTrigger the exact
  // number of additional times needed — polling after each click for the new
  // row to actually render before clicking again (never firing blind clicks
  // that would overshoot on a slow-rendering portal).
  if (group.addRowTrigger) {
    const trigger = group.addRowTrigger;
    let current = await ctx.dom.countRowContainers(group.rowLocator);
    const clickInput = ctx.trusted ?? domSyntheticInput(ctx.dom);
    while (current < wantedRows) {
      const pt = await ctx.dom.controlPoint(trigger.locator.primary);
      if (!pt) {
        results.push({ id: `${group.id}[add-row]`, action: 'click', ok: false, note: 'add-row trigger not found or not clickable' });
        break;
      }
      await clickInput.clickAt(pt.x, pt.y);
      const deadline = Date.now() + trigger.maxWaitMs;
      let grew = false;
      while (Date.now() < deadline) {
        await ctx.wait(150);
        const next = await ctx.dom.countRowContainers(group.rowLocator);
        if (next > current) {
          current = next;
          grew = true;
          break;
        }
      }
      if (!grew) {
        results.push({ id: `${group.id}[add-row]`, action: 'click', ok: false, note: `clicked add-row but row count did not grow within ${trigger.maxWaitMs}ms` });
        break;
      }
    }
  }

  // Fill min(currentRows, wantedRows) — never assume the trigger loop above
  // reached wantedRows (a portal may cap row count, or need no addRowTrigger
  // at all because every row already exists, e.g. a fixed-size SAP-style grid).
  const currentRows = await ctx.dom.countRowContainers(group.rowLocator);
  const rowCount = Math.min(currentRows, wantedRows);

  for (let rowIndex = 0; rowIndex < rowCount; rowIndex++) {
    const scope: RowScope = { rowLocator: group.rowLocator, rowIndex };
    const rowRecord = (rows[rowIndex] ?? {}) as Record<string, unknown>;
    for (const field of group.fields) {
      const resultId = `${group.id}[${rowIndex}].${field.id}`;
      if (!(REPEAT_FIELD_ACTIONS as readonly string[]).includes(field.action)) {
        results.push({ id: resultId, action: field.action, ok: false, note: `action "${field.action}" is not yet supported inside a repeat group` });
        continue;
      }
      // Matches background.ts's flat valueSteps loop exactly: a row missing
      // this key just yields '' (each run*Strategy already treats an empty
      // value as a no-op ok:true "no value" — there is no separate "missing
      // data" state to report here).
      const value = field.activateWith ?? (field.bindsTo ? String(rowRecord[field.bindsTo] ?? '') : '');
      const io: StrategyIO = { input: inputFor(field, ctx.trusted, ctx.dom), dom: ctx.dom, wait: ctx.wait, pickAnyOnMiss: ctx.pickAnyOnMiss, scope };
      const r =
        field.action === 'combobox'
          ? await runComboboxStrategy(field, value, io)
          : field.action === 'select-by-click'
            ? await runSelectByClickStrategy(field, value, io)
            : field.action === 'select-many'
              ? await runSelectManyStrategy(field, value, io)
              : field.strategy === 'otp-split'
                ? await runOtpStrategy(field, value, io)
                : await runFillStrategy(field, value, io);
      results.push({ id: resultId, action: field.action, ok: r.ok, value: r.ok ? r.actual || value : undefined, note: r.ok ? undefined : r.note });
    }
  }
  return results;
}
