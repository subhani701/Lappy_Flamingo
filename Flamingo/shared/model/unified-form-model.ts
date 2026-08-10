// G5 — Unified Form Model (the IR) + merge. EXPLORATION-ENGINE-DESIGN.md §10.
//
// The UFM is the versioned contract between the learner (front-end) and the Recipe Compiler
// (back-end, G6). It is a GRAPH, not executable: the union of every control observed across
// all explored states, each control tagged with WHEN it is present (from reveal-rules), what
// its options DERIVE FROM (behavioral rules), and what it must be filled AFTER (ordering
// rules). The runtime never sees it — the compiler lowers it to a flat recipe.
//
// buildUFM is PURE and DETERMINISTIC: the same exploration output always yields the same UFM
// (controls sorted by id, rules carried verbatim from G4). Everything here is derived from the
// deterministic G3 trace + G4 rule model — no LLM, no wall-clock.

import type { Rule, RuleModel } from '../exploration/rule-inference.js';
import type { WidgetContract, Verify, RepeatPlan } from '../recipe/recipe.js';

// Bumped on a BREAKING IR change; additive fields are a minor bump (§10). The Recipe Compiler
// declares the range it accepts; every compiled recipe records the version it came from.
export const UFM_SCHEMA_VERSION = '1.0';

// One observation of a control in some explored state. ClassifiedControl (rich, base capture)
// and the explorer's ControlObs (minimal, revealed) both adapt to this — buildUFM unifies them.
export interface UfmControlInput {
  locator: string;
  accessibleName: string;
  widgetClass: string;
  required?: boolean;
  disabled?: boolean;
  options?: string[];
  widgetContract?: WidgetContract;
  verify?: Verify;
  repeat?: RepeatPlan; // §1.4 — set when this control is a learned repeatable-group
  group?: string;
  locatorFallbacks?: string[];
}

// WHEN a control is present. 'always' = seen in the initial (base) state. 'conditional' = only
// after activation; `activatedBy` are the reveal-rules that bring it in (empty ⇒ activation
// unknown, which the compiler flags if the control is bound — fail loud, never silently drop).
export type Presence = { kind: 'always' } | { kind: 'conditional'; activatedBy: Rule[] };

// §1b — value-dependent behavior as annotation, not enumerated state.
export interface BehavioralFact {
  optionsDependOn?: string[]; // source control locators whose value constrains this one's options
}

export interface UfmControl {
  id: string; // stable identity = the F1 locator (§10 "union by stable identity")
  locator: string;
  locatorFallbacks?: string[];
  widgetClass: string;
  accessibleName: string;
  required: boolean; // required-in-ANY-active-branch (§10)
  options?: string[]; // union across observations, first-seen order
  widgetContract?: WidgetContract;
  verify?: Verify;
  repeat?: RepeatPlan; // §1.4 — the add/fill sub-plan for a repeatable-group control
  group?: string;
  presence: Presence;
  behavior: BehavioralFact;
  constrainedBy: Rule[]; // ordering rules: this control must be filled AFTER effect.source
  observations: number; // how many states this control was seen in (merge provenance)
}

// Wizard/tab structure. G3 is single-page today → a single implicit step; the field is here so
// the contract is stable when multi-step capture lands (additive, no schema bump).
export interface StepMeta {
  key: string;
  title?: string;
}

export interface UnifiedFormModel {
  schemaVersion: string;
  portalId: string;
  formId: string;
  entry: { readySelector?: string; steps: StepMeta[] };
  controls: UfmControl[]; // union across all states, sorted by id (deterministic)
  rules: Rule[]; // the full G4 business-rule set, carried for provenance/repair
}

export interface BuildUfmInput {
  portalId: string;
  formId: string;
  controls: UfmControlInput[]; // union of observations; MAY repeat a locator across states
  baseLocators: string[]; // locators present in the initial state → presence 'always'
  rules: RuleModel;
  readySelector?: string;
  steps?: StepMeta[];
}

// Union a control's observations across states into one merged view (§10 conflict resolution):
// required = OR (required in any branch ⇒ required), options = union preserving first-seen order,
// scalar metadata = first defined. widgetClass prefers a specific class over a generic 'text'
// fallback (a control seen as bare text in base but as a combobox once revealed keeps combobox).
function mergeObservations(locator: string, obs: UfmControlInput[]): Omit<UfmControl, 'presence' | 'behavior' | 'constrainedBy'> {
  const options: string[] = [];
  const seen = new Set<string>();
  for (const o of obs)
    for (const opt of o.options ?? [])
      if (!seen.has(opt)) {
        seen.add(opt);
        options.push(opt);
      }

  const firstOf = <K extends keyof UfmControlInput>(k: K): UfmControlInput[K] | undefined => obs.map((o) => o[k]).find((v) => v !== undefined && v !== '');
  const specificClass = obs.map((o) => o.widgetClass).find((w) => w && w !== 'text') ?? obs[0]?.widgetClass ?? 'text';

  return {
    id: locator,
    locator,
    locatorFallbacks: firstOf('locatorFallbacks') as string[] | undefined,
    widgetClass: specificClass,
    accessibleName: (firstOf('accessibleName') as string | undefined) ?? locator,
    required: obs.some((o) => o.required === true),
    options: options.length ? options : undefined,
    widgetContract: firstOf('widgetContract') as WidgetContract | undefined,
    verify: firstOf('verify') as Verify | undefined,
    repeat: firstOf('repeat') as RepeatPlan | undefined,
    group: firstOf('group') as string | undefined,
    observations: obs.length,
  };
}

const uniq = (xs: string[]): string[] => [...new Set(xs)];

// Fold the union control set + the G4 rule model into the versioned UFM. Pure/deterministic.
export function buildUFM(input: BuildUfmInput): UnifiedFormModel {
  const byLoc = new Map<string, UfmControlInput[]>();
  for (const c of input.controls) {
    const arr = byLoc.get(c.locator) ?? [];
    arr.push(c);
    byLoc.set(c.locator, arr);
  }

  const base = new Set(input.baseLocators);
  const rules = input.rules.rules;
  const revealRules = rules.filter((r) => r.type === 'structural' && r.effect.kind === 'reveal');
  const optionRules = rules.filter((r) => r.effect.kind === 'constrainOptions');
  const orderRules = rules.filter((r) => r.type === 'ordering' && r.effect.kind === 'orderBefore');

  const controls: UfmControl[] = [];
  for (const [locator, obs] of byLoc) {
    const merged = mergeObservations(locator, obs);

    // Presence: base-present ⇒ always. Otherwise conditional — activatedBy are the reveal-rules
    // that bring it in (may be empty: discovered but activation not inferred → compiler flags it).
    const activatedBy = revealRules.filter((r) => r.effect.target === locator);
    const presence: Presence = base.has(locator) ? { kind: 'always' } : { kind: 'conditional', activatedBy };

    const optionsDependOn = uniq(optionRules.filter((r) => r.effect.target === locator).map((r) => r.effect.source ?? '').filter(Boolean));
    const constrainedBy = orderRules.filter((r) => r.effect.target === locator);

    controls.push({
      ...merged,
      presence,
      behavior: optionsDependOn.length ? { optionsDependOn } : {},
      constrainedBy,
    });
  }

  controls.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)); // deterministic order

  return {
    schemaVersion: UFM_SCHEMA_VERSION,
    portalId: input.portalId,
    formId: input.formId,
    entry: { readySelector: input.readySelector, steps: input.steps ?? [{ key: 'default' }] },
    controls,
    rules,
  };
}
