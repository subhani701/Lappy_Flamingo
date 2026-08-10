// The recipe contract (design doc §3): "the single most important artifact...
// the contract between the three planes." The learner writes it, the monitor
// runs it, the healer patches it.
//
// This file defines the shape ONCE, in Zod. From that single definition we get
// both a runtime validator (recipeSchema.parse) and the static types
// (type Recipe). Because two of a recipe's three authors are language models,
// runtime validation is not optional — a malformed recipe drives a real
// browser toward a binding booking.

import { z } from 'zod';

// ---------------------------------------------------------------------------
// Locators — how to find an element on the page (§3.2)
// ---------------------------------------------------------------------------

// Accessibility-first prefixes are preferred over CSS/XPath because they
// survive redesigns far better. We validate the FORM of a locator string here;
// the monitor resolves it against the live page at run time.
const LOCATOR_PREFIXES = [
  'getByLabel',
  'getByRole',
  'getByPlaceholder',
  'getByText',
  'getByTestId',
  'css',
  'xpath',
] as const;

const locatorSchema = z
  .string()
  .min(1)
  .refine(
    (value) => {
      const colon = value.indexOf(':');
      const prefix = colon > 0 ? value.slice(0, colon) : '';
      if ((LOCATOR_PREFIXES as readonly string[]).includes(prefix)) return true;
      // No recognised prefix: accept a bare CSS or XPath selector.
      return /^[.#[/a-zA-Z*]/.test(value);
    },
    { message: 'not a valid locator (use getByLabel:/getByRole:/css: or a CSS selector)' },
  );

// The ordered fallback chain (§3.2): try primary, then each fallback, before
// declaring a step failed. Absorbs most drift with no AI call.
const locatorChainSchema = z
  .object({
    primary: locatorSchema,
    fallbacks: z.array(locatorSchema).default([]),
  })
  .strict();

// ---------------------------------------------------------------------------
// Steps and submit
// ---------------------------------------------------------------------------

// The action vocabulary (§3.1: fill | select | check | click) plus `combobox`
// for server-backed autocompletes that must be typed into and have an option
// clicked to commit — a plain value-set does not select them. The model may
// only propose these — it observes the page, it does not invent behaviour.
// `select-by-click` was added from real forms (Voltus Enquiry): segmented
// button-groups / option tiles (Incoterms, Mode of Shipment, Direction) where the
// value is chosen by CLICKING the option whose visible label matches — no typing,
// no native listbox. Driven by a trusted click on the matching option element.
// `upload` attaches a file to a file input: `bindsTo` is the record field holding the FILE PATH
// (not a text value). A content script cannot set a file input for security, so an upload step is
// driven by the trusted transport (CDP `DOM.setFileInputFiles` / Playwright `setInputFiles`) — the
// same tier a combobox uses; the tier is recorded on the step and never escalated at run time.
// `repeat-group` fills a REPEATED section from a collection of line-item records (§1.4); its
// bindsTo names the collection, and its `repeat` object carries the add/fill sub-plan.
export const ACTIONS = ['fill', 'select', 'check', 'click', 'combobox', 'select-by-click', 'upload', 'repeat-group'] as const;

// Actions that write a value from the record, and therefore need a bindsTo.
// A `click` presses a control (expand a section, add a row) and writes nothing.
// `repeat-group`'s bindsTo is the collection name, so it is a value action too.
const VALUE_ACTIONS: readonly string[] = ['fill', 'select', 'check', 'combobox', 'select-by-click', 'upload', 'repeat-group'];

// The input TIER a step needs, decided at learn time and executed unchanged in
// production (never runtime escalation). `dom` = plain value/event; `native` =
// framework native-setter fill (React value tracker); `cdp` = trusted CDP input
// (Input.dispatchKeyEvent/MouseEvent), the only tier server-backed comboboxes
// accept. Same command sequence runs under dry-run (Playwright CDP) and the
// operator (chrome.debugger) — the tested path IS the shipped path.
export const INPUT_TIERS = ['dom', 'native', 'cdp'] as const;

// How to READ BACK a widget's committed state and how to compare it against the
// value the current record writes. A widget step is not `ok` until this predicate
// passes — a fill is not a commit (§5.2). Data-driven: the comparison is against
// the row's value at run time, not a fixed string baked into the recipe.
//   readBack: 'value' = the control's .value; 'text' = its visible text (a
//             button-style select carries the selected label as text).
//   match:    'exact'    = equal (trimmed, case-insensitive)
//             'contains' = read-back contains the value (e.g. "General Cargo (98)"
//                          contains "General Cargo") — the default
//             'prefix'   = read-back starts with the value
const verifySchema = z
  .object({
    readBack: z.enum(['value', 'text']),
    match: z.enum(['exact', 'contains', 'prefix']).default('contains'),
    // 'digits' strips non-digits from both sides before comparing — for masked
    // fields. 'phone' additionally tolerates a country-code prefix / leading zero
    // by comparing the trailing significant digits ("+91 9876543210" vs the mask's
    // "098765 43210" — same local number 9876543210).
    normalize: z.enum(['none', 'digits', 'phone']).default('none'),
  })
  .strict();

// F6 — the widget interaction contract, LEARNED at design time by probing the live
// widget (type a probe value, observe what appears) and recorded on the step so the
// run-time is generic: it follows this contract instead of guessing from a hardcoded
// list of container selectors. `optionContainer`/`optionRow` are raw CSS selectors
// (used with querySelectorAll, scoped + size-guarded at run time); `commit` is how a
// choice is finalised. Absent ⇒ the run-time falls back to its global heuristics
// (backward compatible with recipes learned before F6).
const COMMIT_MECHANISMS = ['click-option', 'enter-key', 'double-click', 'modal-row-select'] as const;
// F6 — the COMPLETE widget interaction contract: all five strategies a widget needs to be
// driven and PROVEN at run time, learned once at design time. New fields are optional/defaulted
// so contracts learned before the extension still parse (additive, backward compatible).
//   open      — how options are made to appear: 'click' the control, 'focus' it, or 'type' into
//               it (async search boxes only load options once typed).
//   discovery — 'static' (options already in the DOM once open, e.g. Radix Select) vs
//               'type-to-search' (server-backed; options appear per keystroke).
//   optionContainer / optionRow — WHERE the options render (used with querySelectorAll, scoped +
//               size-guarded at run time).
//   select    — how to MATCH the option whose text carries the wanted value.
//   commit    — how a choice is finalised.
//   verify    — how to READ BACK and confirm the commitment (a fill is not a commit, §5.2).
const OPEN_STRATEGIES = ['click', 'focus', 'type'] as const;
const DISCOVERY_STRATEGIES = ['static', 'type-to-search'] as const;
const SELECT_STRATEGIES = ['exact', 'contains', 'prefix'] as const;
const widgetContractSchema = z
  .object({
    open: z.enum(OPEN_STRATEGIES).default('click'),
    discovery: z.enum(DISCOVERY_STRATEGIES).default('type-to-search'),
    optionContainer: z.string().min(1),
    optionRow: z.string().min(1).optional(),
    select: z.enum(SELECT_STRATEGIES).default('contains'),
    commit: z.enum(COMMIT_MECHANISMS).default('click-option'),
    verify: verifySchema.optional(),
  })
  .strict();

// One field INSIDE a repeat group — a mini-step scoped to the current option/row container at run
// time. It reuses the field vocabulary (locator + action + the record column it fills) but omits
// idempotency/required (inherited from the group) — the runtime resolves its locator RELATIVE to
// the Nth rendered option/row, not the whole page.
const repeatFieldSchema = z
  .object({
    column: z.string().min(1), // the line-item CSV column this field takes its value from
    locator: locatorChainSchema, // resolved within the current option/row container
    action: z.enum(ACTIONS),
    strategy: z.string().min(1).optional(),
    verify: verifySchema.optional(),
    widgetContract: widgetContractSchema.optional(),
  })
  .strict();

// A repeat group (SUCCESS.md §1.4): a section built from a COLLECTION of line-item records grouped
// into UI Options, each with one or more Rows (e.g. the Enquiry cargo tables). The runtime expands
// the bound collection into add-option/add-row clicks + per-field fills (see shared/recipe/repeat.ts).
const repeatSchema = z
  .object({
    collection: z.string().min(1), // the record's line-item collection (e.g. 'cargo')
    optionColumn: z.string().min(1), // groups rows into Options
    rowColumn: z.string().min(1), // orders rows within an Option
    addOption: locatorChainSchema, // clicked to create a new Option (from the 2nd option on)
    addRow: locatorChainSchema, // clicked to create a new Row within an Option (from the 2nd row on)
    optionContainer: z.string().min(1), // selector for the Nth Option block (row-scoping anchor)
    rowContainer: z.string().min(1), // selector for the Nth Row block within an Option
    optionFields: z.array(repeatFieldSchema), // filled once per Option (constant within it)
    rowFields: z.array(repeatFieldSchema), // filled per Row
  })
  .strict();

export const stepSchema = z
  .object({
    id: z
      .string()
      .min(1)
      .regex(/^[a-z0-9][a-z0-9-]*$/, 'id must be lower-kebab-case (e.g. "gross-weight")'),
    // Present for value-bearing actions; absent for a click.
    bindsTo: z.string().min(1).optional(),
    locator: locatorChainSchema,
    action: z.enum(ACTIONS),
    idempotent: z.boolean(),
    required: z.boolean().default(true),
    // Interaction contract (mainly for widgets). inputTier defaults to 'native'
    // (safe for plain fields); a `strategy` names the shared widget recipe used;
    // `verify` proves commitment and is REQUIRED for combobox.
    inputTier: z.enum(INPUT_TIERS).default('native'),
    strategy: z.string().min(1).optional(),
    verify: verifySchema.optional(),
    // F6 — learned per-widget interaction contract (option container/row + commit).
    widgetContract: widgetContractSchema.optional(),
    // §1.4 — present only on a `repeat-group` step: the add/fill sub-plan for the collection.
    repeat: repeatSchema.optional(),
  })
  .strict()
  .superRefine((step, ctx) => {
    const isValueAction = VALUE_ACTIONS.includes(step.action);
    if (isValueAction && step.bindsTo === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['bindsTo'],
        message: `action "${step.action}" must have a bindsTo (the record field to write)`,
      });
    }
    if (!isValueAction && step.bindsTo !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['bindsTo'],
        message: `action "${step.action}" presses a control and must not have a bindsTo`,
      });
    }
    // A combobox is a synthetic widget: it must declare how to verify it
    // committed, because a typed query is not a selection.
    //
    // It is NOT forced to inputTier "cdp". Requiring trusted input assumed every
    // combobox is isTrusted-gated; that is a property of the individual widget,
    // measured per portal by the dry-run, not something to assert here. Forcing
    // it also made the doc's pure-content-script operator (§9.1) unrepresentable.
    // The tier is still decided at LEARN time and recorded on the step — the
    // run-time rule (no escalation) is unchanged.
    if (step.action === 'combobox' && step.verify === undefined) {
      ctx.addIssue({ code: 'custom', path: ['verify'], message: 'combobox steps must declare a verify {readBack, mustMatch}' });
    }
    // A repeat-group step MUST carry its `repeat` sub-plan; a non-repeat step must NOT.
    if (step.action === 'repeat-group' && step.repeat === undefined) {
      ctx.addIssue({ code: 'custom', path: ['repeat'], message: 'repeat-group steps must declare a repeat {collection, addOption, addRow, optionFields, rowFields}' });
    }
    if (step.action !== 'repeat-group' && step.repeat !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['repeat'], message: `action "${step.action}" must not carry a repeat sub-plan` });
    }
  });

// The submit step is separate from `steps` because it is categorically
// different — the one binding action. §3.3 / §10.2: it is never safe to repeat.
// Typing `idempotent` as the literal `false` means a recipe claiming otherwise
// does not parse. The safety rule is enforced by the type system, not by
// whoever remembers it.
const submitSchema = z
  .object({
    locator: locatorChainSchema,
    idempotent: z.literal(false),
  })
  .strict();

// ---------------------------------------------------------------------------
// Success check (§5.2) — success is PROVEN, not assumed
// ---------------------------------------------------------------------------

// A crude but effective catastrophic-backtracking detector: a quantified group
// that itself contains another quantifier — the `(x+)+`/`(a|a)*` shape whose
// match time can go exponential on a crafted or merely unlucky input. This is
// an LLM- and operator-suppliable pattern that later runs against live page
// text (check-success.ts), so it is untrusted input reaching a regex engine —
// a length cap alone does not bound backtracking time, only the shape does.
const CATASTROPHIC_BACKTRACKING_SHAPE = /\([^()]*[+*][^()]*\)[+*]/;

const successCheckSchema = z
  .object({
    // A confirmation string in the expected shape. Must compile as a regex,
    // stay short, and avoid nested-quantifier shapes that can blow up on the
    // page text it will be run against.
    confirmationRegex: z
      .string()
      .min(1)
      .max(200, 'confirmationRegex is too long (max 200 chars) — keep confirmation patterns simple')
      .refine(
        (pattern) => {
          try {
            new RegExp(pattern);
            return true;
          } catch {
            return false;
          }
        },
        { message: 'confirmationRegex must be a valid regular expression' },
      )
      .refine((pattern) => !CATASTROPHIC_BACKTRACKING_SHAPE.test(pattern), {
        message: 'confirmationRegex must not nest a quantifier inside another quantified group (catastrophic backtracking risk)',
      }),
    // Where on the page the confirmation appears.
    readFrom: locatorSchema,
    // Positive success markers that must all be present.
    mustContainText: z.array(z.string().min(1)).default([]),
    // §5.2 condition 4: "no known error markers are present". Required, so the
    // nastiest case — the portal books AND shows an error — can be detected.
    errorMarkers: z.array(z.string().min(1)),
  })
  .strict();

// ---------------------------------------------------------------------------
// Healing policy (§3.1, §6) — a SAFETY decision, set by us, never by the model
// ---------------------------------------------------------------------------

const healingPolicySchema = z
  .object({
    // What the healer may re-locate and retry unattended. A subset of the
    // step actions — never the submit.
    autoHealActions: z.array(z.enum(ACTIONS)),
    // Must always contain "submit": a broken submit locator halts, never heals.
    neverAutoHeal: z
      .array(z.string())
      .refine((targets) => targets.includes('submit'), {
        message: 'neverAutoHeal must include "submit" — a broken submit locator halts, never heals (§3.3)',
      }),
    // Below this diagnosis confidence, halt rather than act (§6.1).
    minConfidence: z.number().min(0).max(1),
    // Circuit breaker: at most this many heals per run (§6.2).
    retryBudget: z.number().int().min(0).max(10),
  })
  .strict();

// ---------------------------------------------------------------------------
// The recipe
// ---------------------------------------------------------------------------

// Two steps resolving to the same element is always a bug — e.g. POL and POD
// both matching the placeholder "Country, Port, Airport". Mechanically
// detectable with no dry-run needed. Applied to the draft and the full recipe.
function duplicateLocatorIssues(
  steps: ReadonlyArray<{ id: string; locator: { primary: string } }>,
): Array<{ index: number; message: string }> {
  const seen = new Map<string, string>();
  const issues: Array<{ index: number; message: string }> = [];
  steps.forEach((step, index) => {
    const owner = seen.get(step.locator.primary);
    if (owner !== undefined) {
      issues.push({
        index,
        message: `duplicate locator "${step.locator.primary}" — also used by step "${owner}". Two steps must not resolve to the same element.`,
      });
    } else {
      seen.set(step.locator.primary, step.id);
    }
  });
  return issues;
}

export const recipeSchema = z
  .object({
    portalId: z.string().regex(/^[a-z0-9-]+$/, 'portalId must be a lower-case slug'),
    version: z.number().int().min(1),
    createdBy: z.enum(['design-agent', 'heal', 'human']),
    createdAt: z.string(),
    // https in production; empty string allowed while a draft is being formed.
    entryUrl: z.union([z.string().url(), z.literal('')]),
    readySelector: locatorSchema,
    steps: z.array(stepSchema).min(1, 'a recipe must have at least one step'),
    submit: submitSchema,
    successCheck: successCheckSchema,
    healingPolicy: healingPolicySchema,
  })
  .strict()
  .superRefine((recipe, ctx) => {
    for (const issue of duplicateLocatorIssues(recipe.steps)) {
      ctx.addIssue({ code: 'custom', path: ['steps', issue.index, 'locator', 'primary'], message: issue.message });
    }
  });

// ---------------------------------------------------------------------------
// Types — derived from the schema, so they can never drift from it
// ---------------------------------------------------------------------------

export type Recipe = z.infer<typeof recipeSchema>;
export type Step = z.infer<typeof stepSchema>;
export type WidgetContract = z.infer<typeof widgetContractSchema>;
export type RepeatPlan = z.infer<typeof repeatSchema>;
export type RepeatField = z.infer<typeof repeatFieldSchema>;
export type CommitMechanism = (typeof COMMIT_MECHANISMS)[number];
export type SuccessCheck = z.infer<typeof successCheckSchema>;
export type Verify = z.infer<typeof verifySchema>;
export type Action = (typeof ACTIONS)[number];
export type InputTier = (typeof INPUT_TIERS)[number];

// ---------------------------------------------------------------------------
// The DRAFT recipe — what the learner (§4.1) can observe from the booking form
// ---------------------------------------------------------------------------
//
// The model proposes only what it can see: the fields, their actions and
// locators, the submit button, and the ready-check. It does NOT propose:
//   - successCheck   — lives on the confirmation page, not the booking form
//   - healingPolicy  — a safety decision, set by us
//   - version/createdBy/createdAt — provenance, stamped by us
//
// Reuses the same step/submit/locator schemas, so a draft's parts are validated
// identically to a full recipe's.
export const draftRecipeSchema = z
  .object({
    portalId: z.string().regex(/^[a-z0-9-]+$/, 'portalId must be a lower-case slug'),
    entryUrl: z.union([z.string().url(), z.literal('')]),
    readySelector: locatorSchema,
    steps: z.array(stepSchema).min(1, 'a recipe must have at least one step'),
    submit: submitSchema,
  })
  .strict()
  .superRefine((recipe, ctx) => {
    for (const issue of duplicateLocatorIssues(recipe.steps)) {
      ctx.addIssue({ code: 'custom', path: ['steps', issue.index, 'locator', 'primary'], message: issue.message });
    }
  });

export type DraftRecipe = z.infer<typeof draftRecipeSchema>;

// ---------------------------------------------------------------------------
// The record schema — the "DB record schema" the learner is given (§4.1)
// ---------------------------------------------------------------------------
//
// A description of the fields a shipment/enquiry record has, so the model can
// map the form's fields onto them. It is an INPUT to the learner, derived from
// the actual data source (e.g. a CSV header), not hard-coded — which is what
// makes the learner portal-agnostic. A step's bindsTo must be one of these
// field names.
export const recordFieldSchema = z
  .object({
    field: z.string().min(1),
    type: z.string().min(1),
    description: z.string().optional(),
    sample: z.string().optional(),
  })
  .strict();

export const recordSchemaSchema = z.array(recordFieldSchema).min(1);

export type RecordField = z.infer<typeof recordFieldSchema>;

// Re-export z so every consumer uses this one Zod instance (avoids two copies
// of Zod disagreeing about what counts as valid).
export { z };
