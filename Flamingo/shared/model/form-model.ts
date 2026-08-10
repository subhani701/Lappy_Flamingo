// The structured form model (Learner v2, P1a) — see LEARNER-V2-DESIGN.md §2, §5.
//
// A `RawControl` is the deterministic capture of one interactive control (the
// extractor produces these from the live DOM). `classifyControl` then assigns a
// `WidgetClass` and the interaction `StrategyHint` using structural signals ONLY
// — no AI. This is the piece that stops the LLM from guessing HOW to drive a
// control: the model decides only WHICH column fills WHICH control; the strategy
// is fixed here, from the same knowledge hard-won on the Suspect + Enquiry forms.

import type { Verify, WidgetContract } from '../recipe/recipe.js';
import type { NameEvidence } from './name-resolver.js';

export type WidgetClass =
  | 'text'
  | 'textarea'
  | 'number'
  | 'checkbox'
  | 'radio-group'
  | 'native-select'
  | 'aria-combobox'
  | 'async-search-select'
  | 'creatable-select'
  | 'button-group'
  | 'date-picker'
  | 'file-upload'
  | 'repeatable-group'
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
  ariaHasPopup?: string; // 'listbox' | 'dialog' | 'grid' | 'true' ...
  ariaExpanded?: boolean;
  ariaAutocomplete?: string; // 'list' | 'inline' | 'none'
  listboxId?: string; // aria-controls / aria-owns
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
  // Set when the extractor collapsed a run of option buttons/tiles into one
  // logical single-select control (Incoterms, Mode of Shipment). The classifier
  // maps this to `button-group`; `options` holds the choices.
  composite?: 'button-group';
  // Raw multi-source name evidence (in-page); fused into `accessibleName` by the
  // Node-side resolver (name-resolver.ts) so every control is self-describing.
  evidence?: NameEvidence;
  // Set by the exploration engine (F3) when this control only exists after a
  // trigger was activated. Drives activation-step injection (F4b) so the runtime
  // re-creates the state before filling.
  activation?: { control: string; equals: string; kind: 'add-row' | 'toggle'; triggerLocator?: string };
  // Set by the F6 live probe (probe-widget.ts) during learn2 — the learned widget
  // interaction contract, carried onto the step by assembleSteps.
  widgetContract?: WidgetContract;
}

// The interaction the runtime should use for a control — aligned to the recipe
// contract. `supported:false` marks a class the recipe schema can't yet encode
// (button-group, date-picker) — surfaced so recipe-gen/validation flags it,
// never silently mis-encoded.
export interface StrategyHint {
  action: 'fill' | 'select' | 'check' | 'combobox' | 'click' | 'select-by-click' | 'upload';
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
  // (file inputs + named upload controls are classified together in the upload branch below)

  // Toggle: checkbox / switch → click to reach the wanted state (idempotent).
  if ((tag === 'input' && type === 'checkbox') || role === 'checkbox' || role === 'switch') {
    return withClass('checkbox', { action: 'check', inputTier: 'native', supported: true });
  }

  // Radio option → one-of-N by clicking the matching option.
  if ((tag === 'input' && type === 'radio') || role === 'radio') {
    return withClass('radio-group', { action: 'select-by-click', inputTier: 'native', strategy: 'select-by-click', verify: VERIFY_VALUE, supported: true });
  }

  // Native <select>.
  if (tag === 'select') {
    return withClass('native-select', { action: 'select', inputTier: 'native', supported: true });
  }

  // Date pickers — classify a date control as `date-picker`, NEVER as a combobox (PLAN §1.6).
  // Native date input is fillable directly. Otherwise the strong, portal-agnostic signal is a
  // DATE MASK shown in the label/placeholder/value — three date components (d/m/y in any order)
  // joined by / - . or space, e.g. "dd/mm/yyyy", "mm-dd-yyyy", "yyyy.mm.dd". No real widget shows
  // that text unless it is a date field, so the mask alone is decisive — it does NOT require a
  // button tag (a Radix date trigger has role=combobox and would otherwise be mis-typed).
  if (tag === 'input' && (type === 'date' || type === 'datetime-local')) {
    return withClass('date-picker', { action: 'fill', inputTier: 'native', supported: true, verify: VERIFY_VALUE });
  }
  const DATE_MASK = /(?:^|[^a-z0-9])(?:d{1,2}|m{1,2}|y{2,4})[/.\- ](?:d{1,2}|m{1,2}|y{2,4})[/.\- ](?:d{1,2}|m{1,2}|y{2,4})(?:$|[^a-z0-9])/i;
  // A weaker word signal (\bdate\b / calendar) needs a corroborating calendar affordance so it
  // never fires on "update"/"validate"/"candidate" (those have no word boundary before "date").
  const calendarAffordance = tag === 'button' || c.ariaHasPopup === 'dialog' || c.ariaHasPopup === 'grid' || /calendar|datepicker|\brdp\b/i.test(c.containerClass ?? '');
  const looksDateWeak = /\b(calendar|date)\b/i.test(name);
  if (DATE_MASK.test(name) || (looksDateWeak && calendarAffordance)) {
    return withClass('date-picker', { action: 'fill', inputTier: 'native', strategy: 'date', supported: true, verify: VERIFY_VALUE });
  }

  // Upload widgets — a "Upload supporting documents" / "Attach files" control is a file picker,
  // NOT a searchable dropdown. Recognise it by name so the widget learner never mistakes it for
  // an async-search (it renders no option panel) and the compiler flags it as a genuine
  // unsupported-widget rather than an "unlearned contract". Not yet drivable (needs a file path).
  if ((tag === 'input' && type === 'file') || /\bupload(ing)?\b|supporting document|attach(ment)?\b|drag[-\s]*(and[-\s]*)?drop|drop\s*(your\s*)?file|browse\s*file|choose\s*file/i.test(name)) {
    // Drivable via the trusted transport (setFileInputFiles): bindsTo carries the FILE PATH.
    return withClass('file-upload', { action: 'upload', inputTier: 'cdp', strategy: 'set-input-files', supported: true, verify: { readBack: 'value', match: 'contains', normalize: 'none' } });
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
