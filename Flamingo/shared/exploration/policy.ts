// G2 — Control classification + per-class exploration policy.
// Design-Time Form Compiler, EXPLORATION-ENGINE-DESIGN.md §2.
//
// Sampling is NOT the primitive — classification is. Every list/lookup control is first
// classified, then explored by a policy that is DETERMINISTIC wherever the value space is
// enumerable, and contract-learning only where it isn't. This is what keeps value
// exploration bounded without probabilistic guessing:
//
//   small-finite   (≤ SMALL_MAX static options)  → explore EVERY value (complete)
//   large-finite   (> SMALL_MAX static options)  → cluster by observed effect, stop on
//                                                   effect-partition STABILITY
//   reference-data (large + non-branching label) → cluster-by-effect with a short K
//   async-search   (options only after keystroke)→ do NOT enumerate; learn the widget
//                                                   contract (F6) + detect derivedFrom
//   non-list       (text/number/textarea)        → skip value exploration
//
// A "branching-suspect" label (Type/Mode/Category/Hazardous…) forces try-all even on a
// large list, because those are exactly the values that reveal structure.

export type ExplorationClass = 'small-finite' | 'large-finite' | 'reference-data' | 'async-search' | 'non-list';
export type PolicyKind = 'explore-all' | 'cluster-by-effect' | 'stability-shortcircuit' | 'contract-only' | 'skip';

export interface ExplorationPolicy {
  kind: PolicyKind;
  maxProbes: number; // hard cap on values tried (budget)
  suspectBranching: boolean; // label implies values change structure → bias toward try-all
  stabilityK?: number; // for effect-partition: stop after K consecutive no-new-effect probes
}

export interface ExplorationDecision {
  class: ExplorationClass;
  policy: ExplorationPolicy;
  reason: string;
}

// Signals the classifier needs — all already captured by the extractor/classifier.
export interface ControlSignals {
  widgetClass: string;
  optionCount: number; // in-DOM options (0 if none rendered without interaction)
  isAsync: boolean; // options are server-backed / appear only after typing
  name: string; // accessibleName + placeholder, for label semantics
}

const SMALL_MAX = 12; // a human-enumerable list; above this we cluster instead of trying all
const LARGE_CAP = 40; // budget ceiling for probing a large list

// Values whose SELECTION tends to change form STRUCTURE — always worth trying exhaustively.
const BRANCHING = /\btype\b|\bmode\b|categor|\bkind\b|method|nature|classif|hazard|option|shipment|direction|incoterm|regime|perishable|oversized/i;
// Big reference lists that (almost) never branch structure — cluster + short-circuit.
const REFERENCE = /countr|currenc|\bport\b|\bcity\b|\bstate\b|region|nationalit|language|timezone|\bunit\b|airport|\bcarrier\b|vendor|supplier|customer|organi[sz]ation|\bagent\b/i;

const LISTY = new Set(['native-select', 'aria-combobox', 'async-search-select', 'creatable-select', 'button-group', 'radio-group']);

export function classifyExploration(s: ControlSignals): ExplorationDecision {
  const suspect = BRANCHING.test(s.name);
  const reference = REFERENCE.test(s.name);

  // Binary toggle: two states, both cheap to explore.
  if (s.widgetClass === 'checkbox' || s.widgetClass === 'switch') {
    return { class: 'small-finite', policy: { kind: 'explore-all', maxProbes: 2, suspectBranching: false }, reason: 'binary toggle (on/off)' };
  }
  if (!LISTY.has(s.widgetClass)) {
    return { class: 'non-list', policy: { kind: 'skip', maxProbes: 0, suspectBranching: false }, reason: 'not a value-list control' };
  }

  // Server-backed search: the option space is unbounded / server-side — never enumerable.
  // Learn the contract + detect a derivedFrom dependency with a couple of probes.
  if (s.isAsync || (s.optionCount === 0 && (s.widgetClass === 'aria-combobox' || s.widgetClass === 'async-search-select' || s.widgetClass === 'creatable-select'))) {
    return { class: 'async-search', policy: { kind: 'contract-only', maxProbes: 2, suspectBranching: suspect }, reason: 'server-backed/async search — not enumerable' };
  }

  const n = s.optionCount;
  if (n > 0 && n <= SMALL_MAX) {
    return { class: 'small-finite', policy: { kind: 'explore-all', maxProbes: n, suspectBranching: suspect }, reason: `${n} static options — explore all` };
  }

  // Large in-DOM list. Branching-suspect → try all (budgeted). Reference → short K. Else cluster.
  if (suspect) {
    return { class: 'large-finite', policy: { kind: 'explore-all', maxProbes: Math.min(n || LARGE_CAP, LARGE_CAP), suspectBranching: true, stabilityK: 8 }, reason: 'branching-suspect label → try all (budgeted)' };
  }
  if (reference) {
    return { class: 'reference-data', policy: { kind: 'stability-shortcircuit', maxProbes: Math.min(n || LARGE_CAP, LARGE_CAP), suspectBranching: false, stabilityK: 3 }, reason: 'reference list → cluster-by-effect, short stability K' };
  }
  return { class: 'large-finite', policy: { kind: 'cluster-by-effect', maxProbes: Math.min(n || LARGE_CAP, LARGE_CAP), suspectBranching: false, stabilityK: 5 }, reason: 'large list → cluster-by-effect' };
}

// --- Effect-partition stability (the deterministic stop rule for large lists) -----------
//
// As we probe a list's values, each probe yields an EFFECT (the hash of its structural
// delta — empty delta is itself one effect class). We keep the set of DISTINCT effects seen
// and count consecutive probes that add nothing new. When that count reaches K, the effect
// partition is STABLE: we've almost certainly seen everything this control structurally
// does, and stop — a deterministic termination on OBSERVED effects, not a random sample.

export interface EffectPartition {
  seen: string[]; // distinct effect hashes, in first-seen order
  consecutiveInert: number; // consecutive probes that produced no NEW effect
}

export function newPartition(): EffectPartition {
  return { seen: [], consecutiveInert: 0 };
}

export function observeEffect(p: EffectPartition, effectHash: string): EffectPartition {
  if (p.seen.includes(effectHash)) {
    return { seen: p.seen, consecutiveInert: p.consecutiveInert + 1 };
  }
  return { seen: [...p.seen, effectHash], consecutiveInert: 0 };
}

export function isStable(p: EffectPartition, k: number): boolean {
  return p.consecutiveInert >= k;
}

export function distinctEffects(p: EffectPartition): number {
  return p.seen.length;
}
