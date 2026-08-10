// G6 — Recipe Compiler. EXPLORATION-ENGINE-DESIGN.md §11.
//
// Lowers the Unified Form Model (the IR, G5) + a column→control binding into a VALIDATED,
// flat, ordered, activation-annotated recipe — the only artifact the runtime executes. The
// UFM is the single source of truth; the runtime never touches exploration/inference artifacts.
//
// PURE + DETERMINISTIC: same (ufm, bindings, env) → same result. It VALIDATES at compile time
// and FAILS LOUD — it never guesses, repairs, or invents. Every emitted step and every error
// is traceable to evidence in the UFM (a control id, a rule id). Fail-loud conditions (§11):
//   • a bound column targets a control not in the UFM        → unknown-binding-target
//   • a bound conditional control has no activation path      → missing-activation-path
//   • the ordering DAG has a cycle                            → dependency-cycle
//   • a combobox has neither a verify nor a widget contract   → incomplete-widget-contract
//   • a bound control's widget class is not drivable          → unsupported-widget
// (no-submit-target / no-success-check gate assembling the FULL recipe, not the step plan.)

import { recipeSchema, stepSchema, type Recipe, type Step, type SuccessCheck, type Verify, type WidgetContract } from './recipe.js';
import type { UnifiedFormModel, UfmControl, Presence } from '../model/unified-form-model.js';
import type { Rule, Predicate } from '../exploration/rule-inference.js';

// The LLM mapping's output (§8): which CSV column each UFM control carries. The compiler treats
// it as data — it validates every binding against the UFM and refuses unreachable ones.
export interface Binding {
  column: string; // the record field the runtime writes
  controlId: string; // the UFM control id (F1 locator) it maps to
}

// The non-UFM parts of a recipe — genuinely not derivable from exploration, so they are explicit
// INPUTS (from capture meta / human ratification), never invented. Absent submit/successCheck
// gate the full-recipe assembly but not the validated step plan.
export interface CompileEnv {
  version?: number;
  createdAt?: string;
  createdBy?: 'design-agent' | 'heal' | 'human';
  entryUrl?: string;
  readySelector?: string;
  submitLocator?: string;
  successCheck?: SuccessCheck;
}

export type CompileErrorCode =
  | 'unknown-binding-target'
  | 'missing-activation-path'
  | 'dependency-cycle'
  | 'incomplete-widget-contract'
  | 'unsupported-widget'
  | 'no-submit-target'
  | 'no-success-check'
  | 'invalid-step';

export interface CompileError {
  code: CompileErrorCode;
  message: string;
  controlId?: string;
  column?: string;
  evidence?: string; // trace back to the UFM (rule id / predicate) that forced this
}

export interface OrderingEdge {
  before: string;
  after: string;
  reason: string; // "activation: rule r_xxxx" | "data-dep: rule r_yyyy"
}

export interface CompileReport {
  boundControls: number;
  fieldSteps: number;
  activationSteps: number;
  droppedDeadNodes: string[]; // controls with no binding and no structural role
  ordering: OrderingEdge[]; // every ordering decision, traced to its rule
}

export interface CompileResult {
  ok: boolean; // no errors
  errors: CompileError[];
  steps: Step[]; // the compiled, ordered, validated step list (each schema-valid)
  report: CompileReport;
  recipe?: Recipe; // the full runtime artifact, assembled only when env is complete AND ok
}

// --- widget-class → action mapping (deterministic) -------------------------------------------

const COMBOBOX_FAMILY = new Set(['aria-combobox', 'async-search-select', 'creatable-select']);

interface ActionSpec {
  action: Step['action'];
  idempotent: boolean;
  strategy?: string;
}
// null ⇒ the class is not drivable by the recipe vocabulary → fail loud (unsupported-widget).
function actionForWidget(widgetClass: string): ActionSpec | null {
  switch (widgetClass) {
    case 'text':
    case 'number':
    case 'textarea':
    case 'date-picker':
      return { action: 'fill', idempotent: true };
    case 'checkbox':
      return { action: 'check', idempotent: true };
    case 'native-select':
      return { action: 'select', idempotent: true };
    case 'radio-group':
    case 'button-group':
      return { action: 'select-by-click', idempotent: true, strategy: 'select-by-click' };
    case 'aria-combobox':
    case 'async-search-select':
    case 'creatable-select':
      return { action: 'combobox', idempotent: true, strategy: 'combobox-type-pick' };
    case 'file-upload':
      // bindsTo carries a FILE PATH; driven by the trusted transport (setFileInputFiles).
      return { action: 'upload', idempotent: true, strategy: 'set-input-files' };
    case 'repeatable-group':
      // A repeat-group binds to a COLLECTION and carries its add/fill sub-plan on control.repeat;
      // the caller special-cases it (needs the repeat metadata, not just an action).
      return { action: 'repeat-group', idempotent: true, strategy: 'repeat-group' };
    default:
      return null; // unknown
  }
}

// --- id slugs (lower-kebab, unique) ----------------------------------------------------------

function slug(s: string): string {
  const base = s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return /^[a-z0-9]/.test(base) ? base : `f-${base || 'field'}`;
}
function uniqueId(want: string, used: Set<string>): string {
  let id = want;
  let n = 2;
  while (used.has(id)) id = `${want}-${n++}`;
  used.add(id);
  return id;
}

// Pick the activation rule to compile: highest confidence, tie-broken by rule id (deterministic).
function pickActivation(activatedBy: Rule[]): Rule | undefined {
  return [...activatedBy].sort((a, b) => b.confidence - a.confidence || (a.id < b.id ? -1 : 1))[0];
}

// --- deterministic topological sort (Kahn, sorted ready set) ---------------------------------

// Deterministic Kahn's sort. Tie-break = the node's ORIGINAL index (insertion/binding order),
// NOT alphabetical — so an unconstrained plan keeps the order the fields were bound in, and
// constraints only move what they must. Stable and reproducible.
function topoSort(nodes: string[], edges: OrderingEdge[]): string[] | null {
  const rank = new Map(nodes.map((n, i) => [n, i]));
  const byRank = (a: string, b: string): number => rank.get(a)! - rank.get(b)!;
  const indeg = new Map(nodes.map((n) => [n, 0]));
  const adj = new Map<string, string[]>(nodes.map((n) => [n, []]));
  for (const e of edges) {
    if (!indeg.has(e.before) || !indeg.has(e.after)) continue;
    adj.get(e.before)!.push(e.after);
    indeg.set(e.after, indeg.get(e.after)! + 1);
  }
  const ready = nodes.filter((n) => indeg.get(n) === 0).sort(byRank);
  const out: string[] = [];
  while (ready.length) {
    const n = ready.shift()!;
    out.push(n);
    for (const m of adj.get(n)!.sort(byRank)) {
      indeg.set(m, indeg.get(m)! - 1);
      if (indeg.get(m) === 0) {
        ready.push(m);
        ready.sort(byRank);
      }
    }
  }
  return out.length === nodes.length ? out : null; // null ⇒ a cycle remains
}

// --- the compiler ----------------------------------------------------------------------------

interface PlannedStep {
  key: string; // node key for ordering = controlId (field) or `activate:${controlId}`
  controlId: string;
  kind: 'field' | 'activation';
  fields: Record<string, unknown>; // to be stepSchema.parsed
}

export function compileRecipe(ufm: UnifiedFormModel, bindings: Binding[], env: CompileEnv = {}): CompileResult {
  const errors: CompileError[] = [];
  const ordering: OrderingEdge[] = [];
  const byId = new Map(ufm.controls.map((c) => [c.id, c]));
  const boundIds = new Set(bindings.map((b) => b.controlId));
  const usedAsTrigger = new Set<string>(); // controls that serve as an activation trigger

  const planned = new Map<string, PlannedStep>();
  const usedStepIds = new Set<string>();

  // Emit an activation press step for an UNBOUND toggle trigger (idempotent:false). Reused
  // across controls that share the trigger. Returns the node key, or null if it can't be pressed.
  const ensureActivationStep = (trigger: UfmControl): string | null => {
    const key = `activate:${trigger.id}`;
    if (planned.has(key)) return key;
    const id = uniqueId(uniqueId(`activate-${slug(trigger.accessibleName)}`, new Set()), usedStepIds);
    planned.set(key, {
      key,
      controlId: trigger.id,
      kind: 'activation',
      fields: {
        id,
        locator: { primary: trigger.locator, fallbacks: trigger.locatorFallbacks ?? [] },
        action: 'click', // a press to reach the revealing state — writes no value
        idempotent: false, // §11.3 — activation steps are never blindly repeated
        required: true,
      },
    });
    return key;
  };

  // 1–2. Resolve bindings → field steps, validating reachability + widget completeness.
  for (const b of bindings) {
    const c = byId.get(b.controlId);
    if (!c) {
      errors.push({ code: 'unknown-binding-target', column: b.column, controlId: b.controlId, message: `column "${b.column}" is mapped to control "${b.controlId}", which is not in the UFM` });
      continue;
    }

    const spec = actionForWidget(c.widgetClass);
    if (!spec) {
      errors.push({ code: 'unsupported-widget', column: b.column, controlId: c.id, message: `control "${c.accessibleName}" (${c.widgetClass}) has no drivable recipe action`, evidence: `widgetClass=${c.widgetClass}` });
      continue;
    }

    // Widget-contract completeness: a combobox MUST carry a verify (proof it committed) or a
    // learned widget contract. Missing both ⇒ fail loud — never a silent default (§11.5).
    const isCombo = COMBOBOX_FAMILY.has(c.widgetClass);
    if (isCombo && !c.verify && !c.widgetContract) {
      errors.push({ code: 'incomplete-widget-contract', column: b.column, controlId: c.id, message: `combobox "${c.accessibleName}" has no verify contract and no learned widget contract — cannot prove commitment`, evidence: `widgetClass=${c.widgetClass}` });
      continue;
    }

    // Repeat-group completeness (§1.4): a repeatable-group MUST carry a learned `repeat` plan
    // (collection + add/fill sub-plan). Missing ⇒ fail loud — never emit an unrunnable iteration.
    if (c.widgetClass === 'repeatable-group' && !c.repeat) {
      errors.push({ code: 'incomplete-widget-contract', column: b.column, controlId: c.id, message: `repeatable-group "${c.accessibleName}" has no learned repeat plan (add-option/add-row triggers + field sub-steps) — cannot iterate`, evidence: `widgetClass=repeatable-group` });
      continue;
    }

    // Reachability + activation. Always-present ⇒ reachable. Conditional ⇒ needs an activation
    // path from a reveal-rule; empty activatedBy ⇒ unreachable (fail loud).
    let requiredOverride: boolean | undefined;
    if (c.presence.kind === 'conditional') {
      const reach = resolveActivation(c, byId, boundIds);
      if (!reach.ok) {
        errors.push({ code: 'missing-activation-path', column: b.column, controlId: c.id, message: reach.message, evidence: reach.evidence });
        continue;
      }
      // Emit an ordered step for EVERY trigger in the chain (G7: context predicates THEN the direct
      // one). Each trigger runs before the control; each also runs before the NEXT trigger, so a
      // 2-hop control's full activation path is compiled (e.g. Incoterms=EXW → Enquiry Type → field).
      let prevKey: string | null = null;
      let activationFailed = false;
      for (const tr of reach.triggers) {
        usedAsTrigger.add(tr.control.id);
        let nodeKey: string;
        if (tr.bound) {
          // A bound field — filling it (with the record's value) IS the activation. This control is
          // conditional on a data-driven value, so it cannot be unconditionally required.
          nodeKey = tr.control.id;
          requiredOverride = false;
        } else {
          const actKey = ensureActivationStep(tr.control); // unbound toggle → press step
          if (!actKey) {
            errors.push({ code: 'missing-activation-path', column: b.column, controlId: c.id, message: `activation trigger "${tr.control.accessibleName}" cannot be pressed`, evidence: `rule ${reach.rule.id}` });
            activationFailed = true;
            break;
          }
          nodeKey = actKey;
        }
        ordering.push({ before: nodeKey, after: c.id, reason: `activation: rule ${reach.rule.id}` });
        if (prevKey) ordering.push({ before: prevKey, after: nodeKey, reason: `activation-order: rule ${reach.rule.id}` });
        prevKey = nodeKey;
      }
      if (activationFailed) continue;
    }

    // Verification strategy: the control's own verify wins; else the contract's embedded verify
    // (the learned VERIFICATION strategy); else, for a combobox with a contract, a safe read-back.
    const contract: WidgetContract | undefined = c.widgetContract;
    const verify: Verify | undefined = c.verify ?? contract?.verify ?? (isCombo && contract ? { readBack: 'value', match: 'contains', normalize: 'none' } : undefined);
    planned.set(c.id, {
      key: c.id,
      controlId: c.id,
      kind: 'field',
      fields: {
        id: uniqueId(slug(b.column), usedStepIds),
        bindsTo: b.column,
        locator: { primary: c.locator, fallbacks: c.locatorFallbacks ?? [] },
        action: spec.action,
        idempotent: spec.idempotent,
        required: requiredOverride ?? c.required,
        inputTier: 'native',
        ...(spec.strategy ? { strategy: spec.strategy } : {}),
        ...(verify ? { verify } : {}),
        ...(contract ? { widgetContract: contract } : {}),
        // §1.4 — a repeat-group step carries its add/fill sub-plan; bindsTo is the collection name.
        ...(c.repeat ? { repeat: c.repeat } : {}),
      },
    });
  }

  // 3. Data-dependency ordering (fill-order): source must be filled before target. Only applies
  // when both ends are emitted field steps (an absent source is inapplicable, not a failure).
  for (const c of ufm.controls) {
    if (!planned.has(c.id)) continue;
    for (const r of c.constrainedBy) {
      const src = r.effect.source;
      if (src && planned.has(src)) ordering.push({ before: src, after: c.id, reason: `data-dep: rule ${r.id}` });
    }
  }

  // 4. Order the steps. A cycle in the DAG is unsatisfiable → fail loud.
  const nodeKeys = [...planned.keys()];
  const orderedKeys = topoSort(nodeKeys, ordering);
  if (!orderedKeys) {
    errors.push({ code: 'dependency-cycle', message: 'the activation/ordering constraints form a cycle and cannot be sequenced', evidence: ordering.map((e) => `${e.before}→${e.after}`).join(', ') });
  }

  // Dead-node report: controls that are neither bound nor an activation trigger.
  const droppedDeadNodes = ufm.controls.filter((c) => !boundIds.has(c.id) && !usedAsTrigger.has(c.id)).map((c) => c.id);

  // 5. Materialise + validate each step against the runtime contract.
  const steps: Step[] = [];
  for (const key of orderedKeys ?? nodeKeys) {
    const p = planned.get(key)!;
    const parsed = stepSchema.safeParse(p.fields);
    if (!parsed.success) {
      errors.push({ code: 'invalid-step', controlId: p.controlId, message: `compiled step for "${p.controlId}" is not schema-valid: ${parsed.error.issues.map((i: { message: string }) => i.message).join('; ')}` });
      continue;
    }
    steps.push(parsed.data);
  }

  const report: CompileReport = {
    boundControls: bindings.length,
    fieldSteps: [...planned.values()].filter((p) => p.kind === 'field').length,
    activationSteps: [...planned.values()].filter((p) => p.kind === 'activation').length,
    droppedDeadNodes,
    ordering,
  };

  const ok = errors.length === 0;
  const result: CompileResult = { ok, errors, steps, report };
  if (ok) {
    const recipe = tryAssembleRecipe(ufm, steps, env, errors);
    if (recipe) result.recipe = recipe;
    result.ok = errors.length === 0; // assembly may add no-submit / no-success-check errors
  }
  return result;
}

// Resolve the activation of a conditional control to its FULL trigger CHAIN. For a single-hop
// rule that's one trigger; for a G7 multi-hop rule it's the context predicates THEN the direct
// predicate, in order (e.g. Incoterms=EXW → Enquiry Type=Pick up → the control appears). Each
// trigger records whether it is a bound field (fill it) or an unbound toggle (press it).
// Cycle-guarded, deterministic.
interface ActivationTrigger {
  control: UfmControl;
  bound: boolean; // a bound field → filling it IS the activation; else an unbound toggle → press it
  op: Predicate['op'];
}
interface ActivationOk {
  ok: true;
  rule: Rule;
  triggers: ActivationTrigger[]; // ordered: context first, direct last
}
interface ActivationFail {
  ok: false;
  message: string;
  evidence?: string;
}
function resolveActivation(c: UfmControl, byId: Map<string, UfmControl>, boundIds: Set<string>, seen: Set<string> = new Set()): ActivationOk | ActivationFail {
  if (seen.has(c.id)) return { ok: false, message: `activation of "${c.accessibleName}" is cyclic`, evidence: [...seen].join('→') };
  seen.add(c.id);
  const presence: Presence = c.presence;
  if (presence.kind !== 'conditional') return { ok: false, message: `"${c.accessibleName}" is not conditional`, evidence: undefined };
  if (presence.activatedBy.length === 0) return { ok: false, message: `conditional control "${c.accessibleName}" has no reveal-rule — its activation path is unknown`, evidence: 'presence.activatedBy=[]' };

  const rule = pickActivation(presence.activatedBy)!;
  // Full activation = the compound CONTEXT predicates (G7 multi-hop prefix) THEN the direct one.
  const chain: Predicate[] = [...(rule.context ?? []), rule.predicate];
  const triggers: ActivationTrigger[] = [];
  for (const pred of chain) {
    const trigger = byId.get(pred.control);
    if (!trigger) return { ok: false, message: `activation trigger "${pred.control}" for "${c.accessibleName}" is not in the UFM`, evidence: `rule ${rule.id}` };
    const bound = boundIds.has(trigger.id);
    // A specific literal trigger value (== / in) on an UNBOUND control cannot be expressed — the
    // recipe format has no literal-value step. Fail loud rather than invent a value.
    if (!bound && pred.op !== 'checked') {
      return { ok: false, message: `activating "${c.accessibleName}" needs "${trigger.accessibleName}" set to a specific value, but it is not bound to any column and the recipe cannot set a literal trigger value`, evidence: `rule ${rule.id} (op ${pred.op})` };
    }
    triggers.push({ control: trigger, bound, op: pred.op });
  }
  return { ok: true, rule, triggers };
}

function tryAssembleRecipe(ufm: UnifiedFormModel, steps: Step[], env: CompileEnv, errors: CompileError[]): Recipe | undefined {
  const readySelector = env.readySelector ?? ufm.entry.readySelector;
  if (steps.length === 0) return undefined; // nothing to run — not a recipe
  if (!env.submitLocator) {
    errors.push({ code: 'no-submit-target', message: 'no submit locator supplied — cannot assemble a runnable recipe' });
    return undefined;
  }
  if (!env.successCheck) {
    errors.push({ code: 'no-success-check', message: 'no successCheck supplied — success must be proven, never assumed (§5.2)' });
    return undefined;
  }
  if (!readySelector) {
    errors.push({ code: 'no-submit-target', message: 'no readySelector available (env or UFM entry)' });
    return undefined;
  }
  const parsed = recipeSchema.safeParse({
    portalId: ufm.portalId,
    version: env.version ?? 1,
    createdBy: env.createdBy ?? 'design-agent',
    createdAt: env.createdAt ?? '',
    entryUrl: env.entryUrl ?? '',
    readySelector,
    steps,
    submit: { locator: { primary: env.submitLocator, fallbacks: [] }, idempotent: false },
    successCheck: env.successCheck,
    // Healing policy is a SAFETY decision set by us (never inferred) — a fixed, conservative default.
    healingPolicy: { autoHealActions: ['fill', 'select', 'check', 'combobox'], neverAutoHeal: ['submit'], minConfidence: 0.8, retryBudget: 2 },
  });
  if (!parsed.success) {
    errors.push({ code: 'invalid-step', message: `assembled recipe is not schema-valid: ${parsed.error.issues.map((i) => `${i.path.map(String).join('.')}: ${i.message}`).join('; ')}` });
    return undefined;
  }
  return parsed.data;
}
