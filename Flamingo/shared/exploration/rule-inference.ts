// G4 — Rule Inference Engine (pure, deterministic, NO LLM).
// Design-Time Form Compiler, EXPLORATION-ENGINE-DESIGN.md §7, §10.
//
// Turns a G3 exploration TRACE (interaction → structural/behavioral delta) into a
// first-class, reusable RULE MODEL — the business logic of the form as
// `IF predicate THEN effect` rules, each carrying evidence + confidence + contradictions
// + its deterministic derivation. This is an intermediate representation (versioned),
// referenced by the Unified Form Model and consumed by the Recipe Compiler; it is ALSO
// reusable by validation, repair, self-healing, and regression testing.
//
// The engine is entirely deterministic: the same trace always yields the same rules. It
// does NOT observe values it wasn't shown — it only asserts what the exploration proved.

import type { StateDelta } from '../model/form-state.js';

export type RuleType = 'structural' | 'behavioral' | 'ordering' | 'validation';
export type PredicateOp = 'set' | '==' | 'in' | 'checked' | 'nonEmpty';
export type EffectKind = 'reveal' | 'hide' | 'enable' | 'disable' | 'require' | 'optional' | 'constrainOptions' | 'orderBefore';

export interface Predicate {
  control: string; // stable control identity (F1 locator)
  op: PredicateOp;
  value?: string | string[];
}
export interface Effect {
  kind: EffectKind;
  target: string; // the control the rule acts on
  source?: string; // for constrainOptions/orderBefore: the control it derives from
}
export interface RuleObservation {
  probeIndex: number; // deterministic ordering — NO wall-clock
  interaction: string; // human-readable interaction that produced the observation
}
export interface Rule {
  id: string; // deterministic, stable across runs (hash of type|context|predicate|effect)
  type: RuleType;
  predicate: Predicate; // the DIRECT trigger (the last interaction that caused the effect)
  context?: Predicate[]; // G7 multi-hop: the additional predicate(s) that must ALSO hold first
  //                        (e.g. Incoterms=="EXW" THEN Enquiry Type=="Pick up" THEN reveal(X)).
  //                        Absent for single-hop rules. The full activation = context ++ [predicate].
  effect: Effect;
  support: number; // observations confirming the rule
  contradictions: number; // observations where predicate held but effect did NOT
  confidence: number; // Laplace-smoothed (support+1)/(support+contradictions+2)
  evidence: RuleObservation[];
  derivation: string; // the deterministic method that produced it
  trace: string; // originating exploration trace id
}
export interface RuleModel {
  schemaVersion: string; // versioned IR contract
  trace: string;
  rules: Rule[];
}

export const RULE_MODEL_SCHEMA_VERSION = '1.0';

// Laplace (Beta(1,1)) smoothed proportion: 1 observation → 0.67 (tentative), grows with
// support, drops with contradictions. Makes "seen more = trusted more" explicit.
export function confidenceOf(support: number, contradictions: number): number {
  return (support + 1) / (support + contradictions + 2);
}

// Below this a rule is "tentative": a single observation → 0.67 (tentative); a merged /
// twice-confirmed rule → ≥0.75 (trusted). The Recipe Compiler compiles trusted rules as
// hard activation steps and surfaces tentative ones for human review.
const CONFIDENCE_FLOOR = 0.7;
export function isTentative(r: Rule): boolean {
  return r.confidence < CONFIDENCE_FLOOR;
}

// A minimal shape of a G3 edge — decoupled from the runner so this stays pure/shared.
export interface TraceInteraction {
  kind: 'toggle' | 'select-option';
  locator: string;
  label: string;
  value?: string;
}
export interface TraceEdge {
  interaction: TraceInteraction; // for a 2-hop edge this is the SECOND (direct) interaction
  delta: StateDelta;
  behavioral: Array<{ locator: string }>;
  path?: TraceInteraction[]; // G7: [trigger, …, direct]. Present on depth-2 edges; context = all but last.
}
export interface ExplorationTraceLike {
  edges: TraceEdge[];
}

function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function predicateOf(it: TraceInteraction): Predicate {
  if (it.kind === 'toggle') return { control: it.locator, op: 'checked' };
  return { control: it.locator, op: '==', value: it.value ?? '' };
}

function describe(it: TraceInteraction): string {
  return it.kind === 'toggle' ? `${it.label} (checked)` : `${it.label} == "${it.value}"`;
}

// Canonical string for a predicate list (context) — order-stable, so the merge key is
// deterministic and a compound (multi-hop) rule never merges with a single-hop one.
function contextKey(ctx: Predicate[] | undefined): string {
  if (!ctx || ctx.length === 0) return '';
  return ctx
    .map((p) => `${p.control}:${p.op}:${Array.isArray(p.value) ? p.value.join(',') : (p.value ?? '')}`)
    .sort()
    .join('&');
}

// The merge key groups observations that assert the SAME (type, context, predicate-control, effect):
// e.g. Incoterms=="EXW" reveals X and Incoterms=="FCA" reveals X → one rule with op 'in'. A 2-hop
// rule's context is part of the key, so it stays distinct from a same-predicate single-hop rule.
function mergeKey(type: RuleType, predControl: string, e: Effect, ctx: Predicate[] | undefined): string {
  return `${type}|${contextKey(ctx)}|${predControl}|${e.kind}|${e.target}|${e.source ?? ''}`;
}

interface Candidate {
  type: RuleType;
  predicate: Predicate;
  context?: Predicate[];
  effect: Effect;
  derivation: string;
  obs: RuleObservation;
}

export function inferRules(trace: ExplorationTraceLike, traceId: string): RuleModel {
  const candidates: Candidate[] = [];

  trace.edges.forEach((e, i) => {
    const pred = predicateOf(e.interaction);
    // G7: a depth-2 edge's `path` is [trigger, …, direct]; the DIRECT interaction is `e.interaction`
    // (== last), and the CONTEXT is every earlier interaction's predicate that must also hold first.
    const context = e.path && e.path.length > 1 ? e.path.slice(0, -1).map(predicateOf) : undefined;
    const obs: RuleObservation = { probeIndex: i, interaction: (context ? `${context.map((p) => `${p.control}${p.value ? `=${Array.isArray(p.value) ? p.value.join('|') : p.value}` : '✓'}`).join(' & ')} → ` : '') + describe(e.interaction) };

    // Structural REVEAL — a control appeared under this interaction.
    for (const a of e.delta.added) {
      candidates.push({ type: 'structural', predicate: pred, context, effect: { kind: 'reveal', target: a.locator }, derivation: context ? 'structural-reveal:2hop-diff-add' : 'structural-reveal:diff-add', obs });
    }
    // Structural HIDE — a control disappeared (the mutually-exclusive other branch).
    for (const r of e.delta.removed) {
      candidates.push({ type: 'structural', predicate: pred, context, effect: { kind: 'hide', target: r.locator }, derivation: context ? 'structural-hide:2hop-diff-remove' : 'structural-hide:diff-remove', obs });
    }
    // BEHAVIORAL — a persisting control's option-set changed ⇒ its options DERIVE FROM the
    // trigger control (Country→Port). Predicate relaxes to "the trigger is set".
    for (const b of e.behavioral) {
      const setPred: Predicate = { control: pred.control, op: 'set' };
      candidates.push({ type: 'behavioral', predicate: setPred, context, effect: { kind: 'constrainOptions', target: b.locator, source: pred.control }, derivation: 'behavioral:option-set-change', obs });
      // ORDERING — a derived control must be filled AFTER its source (fill order constraint).
      candidates.push({ type: 'ordering', predicate: setPred, context, effect: { kind: 'orderBefore', target: b.locator, source: pred.control }, derivation: 'ordering:from-behavioral-dependency', obs });
    }
  });

  return { schemaVersion: RULE_MODEL_SCHEMA_VERSION, trace: traceId, rules: mergeCandidates(candidates, traceId) };
}

function mergeCandidates(candidates: Candidate[], traceId: string): Rule[] {
  const groups = new Map<string, Candidate[]>();
  for (const c of candidates) {
    const k = mergeKey(c.type, c.predicate.control, c.effect, c.context);
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(c);
  }

  const rules: Rule[] = [];
  for (const [key, group] of groups) {
    const first = group[0]!;
    // Merge the predicate: same control, combine distinct '==' values into an 'in' set.
    const values = [...new Set(group.map((g) => (typeof g.predicate.value === 'string' ? g.predicate.value : undefined)).filter((v): v is string => v !== undefined))].sort();
    let predicate: Predicate = first.predicate;
    if (first.predicate.op === '==') {
      predicate = values.length > 1 ? { control: first.predicate.control, op: 'in', value: values } : { control: first.predicate.control, op: '==', value: values[0] ?? '' };
    }
    // Support = number of distinct observations (dedup by probeIndex+interaction).
    const evidence = dedupObs(group.map((g) => g.obs));
    const support = evidence.length;
    const contradictions = 0; // G3 traces confirm-only; G7 repeated probing populates this
    rules.push({
      id: `r_${fnv1a(key)}`,
      type: first.type,
      predicate,
      ...(first.context && first.context.length > 0 ? { context: first.context } : {}),
      effect: first.effect,
      support,
      contradictions,
      confidence: confidenceOf(support, contradictions),
      evidence,
      derivation: first.derivation,
      trace: traceId,
    });
  }
  // Stable ordering: highest-confidence, then id.
  return rules.sort((a, b) => b.confidence - a.confidence || a.id.localeCompare(b.id));
}

function dedupObs(obs: RuleObservation[]): RuleObservation[] {
  const seen = new Set<string>();
  const out: RuleObservation[] = [];
  for (const o of obs) {
    const k = `${o.probeIndex}|${o.interaction}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(o);
    }
  }
  return out;
}
