// The structured form model (Learner v2, P1a) — see LEARNER-V2-DESIGN.md §2, §5.
//
// A `RawControl` is the deterministic capture of one interactive control (the
// extractor produces these from the live DOM). `classifyControl` then assigns a
// `WidgetClass` and the interaction `StrategyHint` using structural signals ONLY
// — no AI. This is the piece that stops the LLM from guessing HOW to drive a
// control: the model decides only WHICH column fills WHICH control; the strategy
// is fixed here, from the same knowledge hard-won on the Suspect + Enquiry forms.

import type { Verify, WidgetContract } from './recipe.js';
import type { NameEvidence } from './name-resolver.js';

// How a conditional control was revealed — enough for the runtime to re-create the
// state deterministically before filling the fields it gates.
export interface Activation {
  control: string; // the trigger's label — the dedup key for one activation
  equals: string; // human summary: 'added' | 'on' | 'checked' | the chosen value
  kind: 'add-row' | 'toggle' | 'check' | 'select-value';
  // How the runtime re-activates it:
  triggerLocator?: string; // the trigger control's locator (button / checkbox / select)
  triggerAction?: 'click' | 'check' | 'select-by-click' | 'combobox' | 'select';
  value?: string; // for 'select-value' — the option that reveals the fields
}

export type WidgetClass =
  | 'text'
  | 'textarea'
  | 'rich-text'
  | 'number'
  | 'checkbox'
  | 'radio-group'
  | 'native-select'
  | 'aria-combobox'
  | 'async-search-select'
  | 'creatable-select'
  | 'button-group'
  | 'date-picker'
  | 'range'
  | 'color'
  | 'multi-select'
  | 'otp-group'
  | 'file-upload'
  | 'unsupported'
  | 'unknown';

// Structural signals captured from one control. Deliberately DOM-agnostic (plain
// data) so it survives page.evaluate serialization and is unit-testable in Node.
export interface RawControl {
  tag: string; // 'input' | 'textarea' | 'select' | 'button' | 'div' ...
  type?: string; // input type attribute
  role?: string; // aria role
  accessibleName: string; // computed accessible name (label/aria/text)
  label?: string; // proximity-resolved visible label
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  readonly?: boolean;
  value?: string;
  options?: string[]; // native <select> options or rendered listbox options
  multiple?: boolean; // element.multiple === true (a native <select multiple>)
  ariaHasPopup?: string; // 'listbox' | 'dialog' | 'grid' | 'true' ...
  ariaExpanded?: boolean;
  ariaAutocomplete?: string; // 'list' | 'inline' | 'none'
  listboxId?: string; // aria-controls / aria-owns
  contentEditable?: boolean; // element.contentEditable === 'true' (a rich-text/WYSIWYG surface, not a real form control)
  ariaPressed?: boolean; // has an aria-pressed attribute — a toggle button not otherwise marked role=checkbox/switch
  dropzoneHint?: boolean; // visible text reads like a drag-and-drop file dropzone ("Drag and drop files here")
  // A text input sitting beside a persistent `role="listbox"` chip/token tray
  // (e.g. SAPUI5's sap.m.MultiComboBox/MultiInput, built on its Tokenizer
  // sub-control — OpenUI5's own TokenizerRenderer.js renders that tray with
  // role="listbox" and class sapMTokenizer; MUI/react-select multi-value
  // widgets follow the same shape). Not a native <select multiple> — the
  // widget has no `.multiple` DOM property — so this is the only structural
  // signal available that the field holds MANY values, not one.
  tokenTrayContainer?: boolean;
  group?: string; // enclosing fieldset legend / segmented group label
  section?: string; // nearest heading/section
  // Raw locator signals (F1) — captured in-page, fused into the locator chain by
  // the Node-side ladder (locator-ladder.ts).
  domId?: string; // element id attribute
  nameAttr?: string; // element name attribute
  dataField?: string; // nearest [data-field] ancestor value
  containerClass?: string; // nearest row-scoped container class (popover-container-<field>_<row>_…)
  locator: string; // primary locator (chain head)
  locatorFallbacks?: string[]; // ordered fallback locators (§3.2)
  // Set when the extractor collapsed a run of controls into one logical
  // control: a run of option buttons/tiles (Incoterms, Mode of Shipment —
  // `options` holds the choices) or a run of single-character OTP/split-code
  // boxes (`otp-group` — one value, split across N boxes at fill time).
  composite?: 'button-group' | 'otp-group';
  // Raw multi-source name evidence (in-page); fused into `accessibleName` by the
  // Node-side resolver (name-resolver.ts) so every control is self-describing.
  evidence?: NameEvidence;
  // Set by the exploration engine when this control only exists after one or more
  // triggers were activated — the ORDERED PATH of activations that reveals it. A
  // form is a state machine with branches; this path is how the field's branch was
  // reached (Incoterms=EXW → Enquiry Type=Export → this field). Empty/absent ⇒ a
  // base field, always present. Drives activation-step injection (F4b) so the runtime
  // re-creates the exact branch before filling. Different records take different
  // paths — that is how one form is filled multiple ways.
  activationPath?: Activation[];
  // Set by the F6 live probe (probe-widget.ts) during learn2 — the learned widget
  // interaction contract, carried onto the step by assembleSteps.
  widgetContract?: WidgetContract;
}

// The interaction the runtime should use for a control — aligned to the recipe
// contract. `supported:false` marks a class the recipe schema can't yet encode
// (button-group, date-picker) — surfaced so recipe-gen/validation flags it,
// never silently mis-encoded.
export interface StrategyHint {
  action: 'fill' | 'select' | 'check' | 'combobox' | 'click' | 'select-by-click' | 'select-many';
  inputTier: 'dom' | 'native' | 'cdp';
  strategy?: string;
  verify?: Verify;
  supported: boolean;
  note?: string;
}

export interface ClassifiedControl extends RawControl {
  widgetClass: WidgetClass;
  strategy: StrategyHint;
}

const VERIFY_VALUE: Verify = { readBack: 'value', match: 'contains', normalize: 'none' };

// Deterministic classification from structural signals. Order matters: the most
// specific signals are checked first.
export function classifyControl(c: RawControl): ClassifiedControl {
  const tag = c.tag.toLowerCase();
  const type = (c.type ?? '').toLowerCase();
  const role = (c.role ?? '').toLowerCase();
  const name = `${c.accessibleName} ${c.placeholder ?? ''}`.toLowerCase();
  const withClass = (widgetClass: WidgetClass, strategy: StrategyHint): ClassifiedControl => ({ ...c, widgetClass, strategy });

  // Segmented / button-group collapsed by the extractor (Incoterms, Mode…) —
  // a one-of-N chosen by clicking the option whose label matches the value.
  if (c.composite === 'button-group') {
    return withClass('button-group', { action: 'select-by-click', inputTier: 'native', strategy: 'select-by-click', verify: VERIFY_VALUE, supported: true });
  }

  // OTP / split-code group collapsed by the extractor (a run of single-
  // character boxes) — one value, distributed one character per box at fill
  // time (runtime/widgets/otp-group.ts). Still just a 'fill' action — the
  // `strategy` name is what tells the runtime to split instead of typing the
  // whole string into one element.
  if (c.composite === 'otp-group') {
    return withClass('otp-group', { action: 'fill', inputTier: 'native', strategy: 'otp-split', verify: VERIFY_VALUE, supported: true });
  }

  // File upload — recognised but not yet drivable. Setting `input.files`
  // programmatically is blocked by the browser for security, full stop, even
  // with trusted synthetic events — only real CDP (`DOM.setFileInputFiles`)
  // can do it, which this operator deliberately doesn't have (no `debugger`
  // permission — see Part 8's "why synthetic input" reasoning). Labeled
  // honestly rather than silently attempted.
  if (tag === 'input' && type === 'file') {
    return withClass('file-upload', { action: 'fill', inputTier: 'native', supported: false, note: 'file upload not yet supported' });
  }

  // Canvas-based input (signature pad, drawing field) — there is no DOM
  // VALUE to set at all; the control's state is pixels, only reachable by
  // simulating a drag gesture, a completely different capability than
  // anything in this codebase. Captured (so it's an honest, specific `pending`
  // entry in the coverage report) but never attempted.
  if (tag === 'canvas') {
    return withClass('unsupported', { action: 'fill', inputTier: 'native', supported: false, note: 'canvas/drawing input — not drivable via DOM automation' });
  }

  // A drag-and-drop file dropzone with no underlying <input type=file> a
  // human could type into (that case is already handled above) — recognised
  // by its own visible wording ("Drag and drop files here"), captured by
  // capture.ts. No synthetic event sequence produces a real OS-level drag;
  // this is a hard platform limit, not a missing feature.
  if (c.dropzoneHint) {
    return withClass('unsupported', { action: 'fill', inputTier: 'native', supported: false, note: 'drag-and-drop file zone — requires real OS-level drag events, not available to a content script' });
  }

  // Toggle: checkbox / switch / an ARIA-pressed-only toggle button (no
  // role=checkbox/switch at all — just aria-pressed, per the ARIA spec's own
  // definition of a toggle button) → click to reach the wanted state
  // (idempotent, same as any other checkbox — see filling/apply-step.ts).
  if ((tag === 'input' && type === 'checkbox') || role === 'checkbox' || role === 'switch' || c.ariaPressed) {
    return withClass('checkbox', { action: 'check', inputTier: 'native', supported: true });
  }

  // Radio option → one-of-N by clicking the matching option.
  if ((tag === 'input' && type === 'radio') || role === 'radio') {
    return withClass('radio-group', { action: 'select-by-click', inputTier: 'native', strategy: 'select-by-click', verify: VERIFY_VALUE, supported: true });
  }

  // Native <select multiple> — a real, checkable DOM signal (element.multiple),
  // not a guess. The record's value is a delimiter-separated list, applied as
  // N separate selections (shared/widget-strategies.ts's runSelectManyStrategy).
  if (tag === 'select' && c.multiple) {
    return withClass('multi-select', {
      action: 'select-many',
      inputTier: 'native',
      strategy: 'select-many',
      verify: { readBack: 'text', match: 'contains', normalize: 'none' },
      supported: true,
    });
  }

  // A tag/chip-input multi-select (no native .multiple to check) — see
  // tokenTrayContainer's own doc comment. Same action/strategy as the native
  // case; runSelectManyStrategy's tag-input fallback path (open/type/pick per
  // value) already handles a widget with no setMultiSelect transport.
  if (c.tokenTrayContainer) {
    return withClass('multi-select', {
      action: 'select-many',
      inputTier: 'native',
      strategy: 'select-many',
      verify: { readBack: 'text', match: 'contains', normalize: 'none' },
      supported: true,
    });
  }

  // Native <select>.
  if (tag === 'select') {
    return withClass('native-select', { action: 'select', inputTier: 'native', supported: true });
  }

  // Date/time-family native inputs: all fillable the same way (whole-value
  // native fill — input/synthetic-type.ts's CONSTRAINED_INPUT set already
  // covers all of these; only the classification route here was missing).
  // A button that opens a calendar overlay is a different, harder case —
  // still not yet supported.
  if (tag === 'input' && (type === 'date' || type === 'datetime-local' || type === 'month' || type === 'week' || type === 'time')) {
    return withClass('date-picker', { action: 'fill', inputTier: 'native', supported: true, verify: VERIFY_VALUE });
  }
  const looksDate = /dd\/?mm\/?yyyy|date|calendar/i.test(name);
  if (looksDate && (tag === 'button' || c.ariaHasPopup === 'dialog' || c.ariaHasPopup === 'grid')) {
    return withClass('date-picker', { action: 'click', inputTier: 'native', strategy: 'date', supported: false, note: 'calendar date-picker pending schema support' });
  }

  // Range slider — a plain numeric value, native fill (whole-value, per
  // CONSTRAINED_INPUT — a partial like "5" while dragging isn't meaningful
  // here anyway).
  if (tag === 'input' && type === 'range') {
    return withClass('range', { action: 'fill', inputTier: 'native', supported: true });
  }

  // Color picker — value is a '#rrggbb' string; same native whole-value fill.
  if (tag === 'input' && type === 'color') {
    return withClass('color', { action: 'fill', inputTier: 'native', supported: true });
  }

  // Combobox family: role=combobox, an owned listbox, an autocomplete input, OR a
  // control wrapped in this portal's `popover-container-*` (the searchable-dropdown
  // wrapper — the aria markers live on the portalled listbox, not the input, so the
  // control itself looks like a bare text input). The container class is a general
  // UI-framework signal, not a hardcoded field. This reclassifies the Email/Phone/
  // Social type-selects, Role, and Department from `text` to a type-then-pick combobox.
  const inPopover = /popover-container-/i.test(c.containerClass ?? '');
  const listy = role === 'combobox' || c.ariaHasPopup === 'listbox' || Boolean(c.listboxId) || (Boolean(c.ariaAutocomplete) && c.ariaAutocomplete !== 'none') || inPopover;
  if (listy) {
    const creatable = (c.options ?? []).some((o) => /create|add\b|new\b/i.test(o));
    if (creatable) {
      return withClass('creatable-select', { action: 'fill', inputTier: 'native', strategy: 'type-and-enter', verify: VERIFY_VALUE, supported: true });
    }
    const asyncish = c.ariaAutocomplete === 'list' || /search|country|port|city|carrier|airport/i.test(name);
    return withClass(asyncish ? 'async-search-select' : 'aria-combobox', {
      action: 'combobox',
      inputTier: 'native',
      strategy: 'combobox-type-pick',
      verify: VERIFY_VALUE,
      supported: true,
    });
  }

  // Rich-text / WYSIWYG surface (Slate, Quill, Draft.js, TipTap, Lexical, or a
  // hand-built one) — a plain contenteditable div, not a real form control at
  // all. Driven with the SAME 'fill' action as a plain text field (the write
  // MECHANICS differ — see runtime/dom/contenteditable.ts — but the recipe
  // shape doesn't need to know that). Flagged honestly: inserting plain text
  // does not preserve bold/bullets/etc. the editor may already hold.
  if (c.contentEditable) {
    return withClass('rich-text', { action: 'fill', inputTier: 'native', supported: true, note: 'rich-text — plain text only, formatting is not preserved' });
  }

  // Textarea.
  if (tag === 'textarea') {
    return withClass('textarea', { action: 'fill', inputTier: 'native', supported: true });
  }

  // Number / spinbutton.
  if ((tag === 'input' && type === 'number') || role === 'spinbutton') {
    return withClass('number', { action: 'fill', inputTier: 'native', supported: true });
  }

  // Plain text-like input.
  const textTypes = ['', 'text', 'email', 'tel', 'url', 'search', 'password'];
  const isTextInput = (tag === 'input' && textTypes.includes(type)) || role === 'textbox' || c.tag === 'textbox';

  // input[list="..."] (a native datalist-backed field) is deliberately driven
  // as plain `fill`, NOT `combobox`, even though it carries an implicit ARIA
  // combobox role (see runtime/locator/by-role.ts's ROLE_SELECTORS.combobox)
  // and RawControl.options is populated from its <datalist> (capture.ts's
  // optionsOf()). Unlike every OTHER combobox this classifier recognises,
  // its suggestion popup is native browser/OS chrome — not a DOM tree — so
  // there is nothing a synthetic/trusted click could ever land on; typing
  // alone already commits the value (the datalist doesn't even constrain it
  // to a listed option, per the WHATWG spec). Routing it to `combobox` would
  // make runComboboxStrategy try to click an option that structurally cannot
  // exist, turning a working plain-fill into a guaranteed failure.

  // A textbox with a search/lookup placeholder ("Search ports…", "Country, Port,
  // Airport", "Country, City", "Choose…") is a SEARCH-AND-SELECT autocomplete even
  // without aria markers. It must be driven type-then-PICK (combobox): typing the
  // value and pressing Enter does NOT commit — the field stays "required" until a
  // matching option is clicked (proven live: Origin "Mumbai"/Destination "Chennai"
  // typed but rejected as "Port of loading is required"). So: action `combobox`,
  // not `fill`+type-and-enter.
  if (isTextInput && /country|port|airport|\bcity\b|choose|search|lookup|type to/i.test(name)) {
    return withClass('async-search-select', { action: 'combobox', inputTier: 'native', strategy: 'combobox-type-pick', verify: VERIFY_VALUE, supported: true });
  }

  if (isTextInput) {
    // A phone field is often masked (drops the country code, re-groups, adds a
    // leading zero) — verify on trailing significant digits, not the literal text.
    const phoneish = type === 'tel' || /\bphone\b|\bmobile\b|\btel\b|contact number|whatsapp number|\bcell\b/i.test(name);
    const verify: Verify | undefined = phoneish ? { readBack: 'value', match: 'contains', normalize: 'phone' } : undefined;
    return withClass('text', { action: 'fill', inputTier: 'native', supported: true, ...(verify ? { verify } : {}) });
  }

  return withClass('unknown', { action: 'fill', inputTier: 'native', supported: false, note: 'unclassified control' });
}

// Convenience: classify a whole capture.
export function classifyAll(controls: RawControl[]): ClassifiedControl[] {
  return controls.map(classifyControl);
}

// A classified control with a stable id, so the LLM can reference it by id (not
// by re-quoting the label) and the deterministic assembler can look it up.
export interface IdentifiedControl extends ClassifiedControl {
  id: string;
}

export function assignIds(controls: ClassifiedControl[]): IdentifiedControl[] {
  return controls.map((c, i) => ({ ...c, id: `c${i + 1}` }));
}

// The complete evidence bundle handed to the mapping step (§6). One state for
// now; the exploration engine (P2) will merge many states into this same shape.
export interface UnifiedFormModel {
  portalId: string;
  formHeading?: string;
  submitName?: string;
  controls: IdentifiedControl[];
}
