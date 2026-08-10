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
  'getByLabelNth', // getByLabelNth:<label>|<k> — the k-th control with this label (repeated fields)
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
// `select-many` drives a multi-value control (a native <select multiple> or a
// tag/chip-style combobox) — the record's value is a delimiter-separated list
// (see `multiDelimiter` below), applied as N separate selections rather than
// one. Everything else about it follows the same rules as any other
// value-bearing action (bindsTo, verify, idempotent).
export const ACTIONS = ['fill', 'select', 'check', 'click', 'combobox', 'select-by-click', 'select-many'] as const;

// Actions that write a value from the record, and therefore need a bindsTo.
// A `click` presses a control (expand a section, add a row) and writes nothing.
const VALUE_ACTIONS: readonly string[] = ['fill', 'select', 'check', 'combobox', 'select-by-click', 'select-many'];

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
const widgetContractSchema = z
  .object({
    optionContainer: z.string().min(1),
    optionRow: z.string().min(1).optional(),
    commit: z.enum(COMMIT_MECHANISMS).default('click-option'),
  })
  .strict();

const stepSchema = z
  .object({
    id: z
      .string()
      .min(1)
      .regex(/^[a-z0-9][a-z0-9-]*$/, 'id must be lower-kebab-case (e.g. "gross-weight")'),
    // Present for value-bearing actions; absent for a click.
    bindsTo: z.string().min(1).optional(),
    // An ACTIVATION step sets a FIXED value (not from the record) to re-create a
    // conditional state — e.g. select Category = "Hazardous" so the cargo sub-form
    // appears before the fields that live in it are filled. Mutually exclusive with
    // bindsTo. Value-driven reveals depend on this (F4b, generalized).
    activateWith: z.string().min(1).optional(),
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
    // select-many only: how the record's single string value splits into
    // multiple selections. Optional, defaulted at the strategy level (not
    // here) so the schema stays minimal — most recipes never need it.
    multiDelimiter: z.string().min(1).optional(),
    // F6 — learned per-widget interaction contract (option container/row + commit).
    widgetContract: widgetContractSchema.optional(),
  })
  .strict()
  .superRefine((step, ctx) => {
    const isValueAction = VALUE_ACTIONS.includes(step.action);
    const hasBind = step.bindsTo !== undefined;
    const hasActivate = step.activateWith !== undefined;
    if (isValueAction && !hasBind && !hasActivate) {
      ctx.addIssue({
        code: 'custom',
        path: ['bindsTo'],
        message: `action "${step.action}" must have a bindsTo (the record field to write) or an activateWith (a fixed value to set)`,
      });
    }
    if (hasBind && hasActivate) {
      ctx.addIssue({ code: 'custom', path: ['activateWith'], message: 'a step has either bindsTo (record value) or activateWith (fixed activation value), not both' });
    }
    if (!isValueAction && hasBind) {
      ctx.addIssue({
        code: 'custom',
        path: ['bindsTo'],
        message: `action "${step.action}" presses a control and must not have a bindsTo`,
      });
    }
    if (!isValueAction && hasActivate) {
      ctx.addIssue({ code: 'custom', path: ['activateWith'], message: `action "${step.action}" cannot carry an activateWith value` });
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
    // select-many is just as synthetic as combobox — N selections aren't
    // proven committed without reading back what the widget actually holds.
    if (step.action === 'select-many' && step.verify === undefined) {
      ctx.addIssue({ code: 'custom', path: ['verify'], message: 'select-many steps must declare a verify {readBack, mustMatch}' });
    }
    if (step.multiDelimiter !== undefined && step.action !== 'select-many') {
      ctx.addIssue({ code: 'custom', path: ['multiDelimiter'], message: `multiDelimiter only applies to a "select-many" step, not "${step.action}"` });
    }
  });

// ---------------------------------------------------------------------------
// Repeat groups — repeating row/line-item structures
// ---------------------------------------------------------------------------
//
// Fixes a real, dangerous gap: a repeated-row table (SAP-style line items) was
// previously handled by fusing every row's same-labeled field onto ONE
// locator, then disambiguating with `getByLabelNth:<label>|<k>` — where `k`
// is a document-order index baked in AT LEARN TIME. At REPLAY time, the
// runtime re-derives "the k-th match" from the LIVE DOM with no memory of
// which physical row `k` originally meant. Inserting, deleting, or
// reordering a single row anywhere in the table silently shifts every
// downstream row's locator to the WRONG physical row — a confident wrong
// answer, not a detectable miss, because the primary locator still resolves
// fine and verification only checks "does the written value match", never
// "did I write to the right row".
//
// A RepeatGroup fixes this by never baking a row index into a locator at all:
// `rowLocator` matches EVERY current row container, resolved fresh at every
// replay (never a frozen count); each `RepeatField.locator` is expressed
// RELATIVE TO one row's root element, so it's already unique WITHIN that row
// with no index needed. Row identity at replay time is "whichever DOM
// element currently matches `rowLocator`, in position i" — re-derived live,
// every run, which is what makes a structural change between learn and
// replay safe instead of silently corrupting.
//
// Fully additive: `repeatGroups` defaults to `[]` on both schemas below, so
// an existing recipe with no `repeatGroups` key parses completely unchanged
// — this is the SAME pattern `fallbacks` already uses on a locator chain.

// A row-relative locator is syntactically IDENTICAL to a normal one
// (getByLabel:Qty, css:input[name="qty"]) — the only thing that makes it
// row-scoped is WHERE it lives in the JSON (inside a RepeatGroup's `fields`,
// never the flat `steps` array), which the runtime already knows structurally
// because it iterates the two arrays separately. No new locator syntax to
// teach the compiler, the LLM, or buildLocatorChain.
const rowLocatorChainSchema = locatorChainSchema;

// The bindsTo/activateWith mutual-exclusion + isValueAction rules a step-like
// object must satisfy — shared by stepSchema (above) and repeatFieldSchema
// (below) so the same invariant can't drift between a flat step and a
// row-template field.
function validateBindingShape(
  step: { action: string; bindsTo?: string; activateWith?: string },
  ctx: z.RefinementCtx,
): void {
  const isValueAction = VALUE_ACTIONS.includes(step.action);
  const hasBind = step.bindsTo !== undefined;
  const hasActivate = step.activateWith !== undefined;
  if (isValueAction && !hasBind && !hasActivate) {
    ctx.addIssue({
      code: 'custom',
      path: ['bindsTo'],
      message: `action "${step.action}" must have a bindsTo (the record field to write) or an activateWith (a fixed value to set)`,
    });
  }
  if (hasBind && hasActivate) {
    ctx.addIssue({ code: 'custom', path: ['activateWith'], message: 'a step has either bindsTo (record value) or activateWith (fixed activation value), not both' });
  }
  if (!isValueAction && hasBind) {
    ctx.addIssue({ code: 'custom', path: ['bindsTo'], message: `action "${step.action}" presses a control and must not have a bindsTo` });
  }
  if (!isValueAction && hasActivate) {
    ctx.addIssue({ code: 'custom', path: ['activateWith'], message: `action "${step.action}" cannot carry an activateWith value` });
  }
}

const repeatFieldSchema = z
  .object({
    id: z
      .string()
      .min(1)
      .regex(/^[a-z0-9][a-z0-9-]*$/, 'id must be lower-kebab-case'),
    bindsTo: z.string().min(1).optional(),
    activateWith: z.string().min(1).optional(),
    locator: rowLocatorChainSchema,
    action: z.enum(ACTIONS),
    idempotent: z.boolean(),
    required: z.boolean().default(true),
    inputTier: z.enum(INPUT_TIERS).default('native'),
    strategy: z.string().min(1).optional(),
    verify: verifySchema.optional(),
    // select-many only — same field, same meaning as stepSchema's. Present here
    // too (a repeat row can legitimately hold a per-row tag/chip multi-select)
    // so RepeatField stays a structural match for every field widget-strategies.ts's
    // run*Strategy functions read off a Step, letting fillRepeatGroup call them
    // with a RepeatField unchanged.
    multiDelimiter: z.string().min(1).optional(),
    widgetContract: widgetContractSchema.optional(),
  })
  .strict()
  .superRefine((field, ctx) => {
    validateBindingShape(field, ctx);
    if (field.action === 'combobox' && field.verify === undefined) {
      ctx.addIssue({ code: 'custom', path: ['verify'], message: 'combobox fields must declare a verify {readBack, mustMatch}' });
    }
    if (field.action === 'select-many' && field.verify === undefined) {
      ctx.addIssue({ code: 'custom', path: ['verify'], message: 'select-many fields must declare a verify {readBack, mustMatch}' });
    }
    // getByLabelNth is the exact positional escape hatch that caused the
    // original bug (§ comment above) — it has no legitimate use inside a row
    // template, since a row-relative getByLabel is already unique WITHIN the
    // row without any index at all.
    if (/^getByLabelNth:/.test(field.locator.primary)) {
      ctx.addIssue({
        code: 'custom',
        path: ['locator', 'primary'],
        message: 'getByLabelNth is not valid inside a repeat-group row template — a row-relative getByLabel is already unique within the row',
      });
    }
  });

const addRowTriggerSchema = z
  .object({
    // The button/control that creates ONE additional row when clicked.
    // Resolved against the FORM scope (like a normal step locator) — it is
    // document-relative, not row-relative: there is one "Add line" button for
    // the whole table, not one per row.
    locator: locatorChainSchema,
    action: z.literal('click'),
    // How long to wait for a newly-clicked row to actually render before
    // clicking Add again — bounds ONE add-row attempt, not the whole fill.
    maxWaitMs: z.number().int().min(0).max(20000).default(4000),
  })
  .strict();

const repeatGroupSchema = z
  .object({
    id: z
      .string()
      .min(1)
      .regex(/^[a-z0-9][a-z0-9-]*$/, 'id must be lower-kebab-case'),
    // Matches EVERY current row container — not a single-element locator like
    // a step's. The runtime resolves this fresh, in live document order,
    // every single fill — never a count frozen at learn time.
    rowLocator: locatorChainSchema,
    // The record field holding the array of per-row values (see
    // RepeatRecordValue below).
    bindsToArray: z.string().min(1),
    fields: z.array(repeatFieldSchema).min(1, 'a repeat group must template at least one field'),
    addRowTrigger: addRowTriggerSchema.optional(),
    // A safety ceiling against a malformed record (e.g. a runaway array) —
    // explicit and reviewable, mirroring healingPolicy.retryBudget's style.
    maxRows: z.number().int().min(1).max(500).default(200),
  })
  .strict()
  .superRefine((group, ctx) => {
    // The row-scoped analogue of duplicateLocatorIssues: two fields in the
    // SAME row template must not share a row-relative primary. Deliberately
    // NOT compared against the flat `steps` array — a row-relative locator
    // and a flat step's locator can legitimately share the same STRING while
    // resolving to different elements (different roots), so a textual
    // cross-check there would be a false-positive generator.
    for (const issue of duplicateLocatorIssues(group.fields)) {
      ctx.addIssue({ code: 'custom', path: ['fields', issue.index, 'locator', 'primary'], message: issue.message });
    }
  });

export type RepeatGroup = z.infer<typeof repeatGroupSchema>;
export type RepeatField = z.infer<typeof repeatFieldSchema>;

// The shape `record[group.bindsToArray]` must have at replay time — one flat
// object per row, keyed by each RepeatField's `bindsTo`. A documentation
// type: the recipe schema doesn't (and can't) validate a specific record's
// shape, exactly as a flat step's `record[step.bindsTo]` lookup is untyped
// today.
export type RepeatRecordValue = Array<Record<string, unknown>>;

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

// A rough, deliberately conservative catastrophic-backtracking detector: a
// quantified group whose own body is ALSO quantified (`(a+)+`, `(a*)+`,
// `(a+)*` and similar) is the textbook shape that makes RegExp matching
// exponential on a crafted input. `evaluateSuccess()` (success-check.ts) runs
// `confirmationRegex` against every token of a page's confirmation region on
// every run — a pathological pattern there is a real ReDoS surface, not a
// theoretical one, since `confirmationRegex` can originate from an LLM
// suggestion, not just a careful human. This is a floor, not a proof of
// safety: it catches the common shape without attempting a full backtracking
// analysis.
const CATASTROPHIC_BACKTRACKING_SHAPE = /\([^()]*[+*]\)[+*]/;

const successCheckSchema = z
  .object({
    // A confirmation string in the expected shape. Must compile as a regex.
    // Length-capped and shape-checked (see CATASTROPHIC_BACKTRACKING_SHAPE) —
    // this pattern runs against untrusted page text on every single run.
    confirmationRegex: z
      .string()
      .min(1)
      .max(200, 'confirmationRegex is too long (max 200 chars) — a real confirmation code/id pattern never needs to be longer')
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
        message: 'confirmationRegex looks like it could cause catastrophic backtracking (a quantified group whose body is itself quantified, e.g. "(a+)+") — rewrite it without nested quantifiers',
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

// A field can be bound as a scalar (a flat step's `bindsTo`) or as an array
// (a repeat group's `bindsToArray`) — never both. Shared by recipeSchema and
// draftRecipeSchema so the two can't drift on this rule.
function repeatGroupBindingIssues(
  steps: ReadonlyArray<{ bindsTo?: string }>,
  repeatGroups: ReadonlyArray<{ bindsToArray: string }>,
): Array<{ index: number; message: string }> {
  const flatBinds = new Set(steps.map((s) => s.bindsTo).filter((b): b is string => Boolean(b)));
  const issues: Array<{ index: number; message: string }> = [];
  repeatGroups.forEach((g, i) => {
    if (flatBinds.has(g.bindsToArray)) {
      issues.push({ index: i, message: `"${g.bindsToArray}" is already bound by a flat step — a field cannot be both scalar and an array group` });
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
    // Repeatable row/line-item groups (see the "Repeat groups" section above).
    // Additive: absent on an old recipe ⇒ `[]`, byte-identical to today.
    repeatGroups: z.array(repeatGroupSchema).default([]),
    submit: submitSchema,
    successCheck: successCheckSchema,
    healingPolicy: healingPolicySchema,
  })
  .strict()
  .superRefine((recipe, ctx) => {
    for (const issue of duplicateLocatorIssues(recipe.steps)) {
      ctx.addIssue({ code: 'custom', path: ['steps', issue.index, 'locator', 'primary'], message: issue.message });
    }
    for (const issue of repeatGroupBindingIssues(recipe.steps, recipe.repeatGroups)) {
      ctx.addIssue({ code: 'custom', path: ['repeatGroups', issue.index, 'bindsToArray'], message: issue.message });
    }
  });

// ---------------------------------------------------------------------------
// Types — derived from the schema, so they can never drift from it
// ---------------------------------------------------------------------------

export type Recipe = z.infer<typeof recipeSchema>;
export type Step = z.infer<typeof stepSchema>;
export type WidgetContract = z.infer<typeof widgetContractSchema>;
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
    repeatGroups: z.array(repeatGroupSchema).default([]),
    submit: submitSchema,
  })
  .strict()
  .superRefine((recipe, ctx) => {
    for (const issue of duplicateLocatorIssues(recipe.steps)) {
      ctx.addIssue({ code: 'custom', path: ['steps', issue.index, 'locator', 'primary'], message: issue.message });
    }
    for (const issue of repeatGroupBindingIssues(recipe.steps, recipe.repeatGroups)) {
      ctx.addIssue({ code: 'custom', path: ['repeatGroups', issue.index, 'bindsToArray'], message: issue.message });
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
