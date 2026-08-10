// G1 — Structural state: signature, canonical hash, diff.
// The foundation of the Design-Time Form Compiler (EXPLORATION-ENGINE-DESIGN.md).
//
// A form is explored as a graph of STRUCTURAL states (which controls are visible /
// enabled / required, and the active step/tab/dialog) — NOT value assignments. This
// module makes two structural states comparable:
//   - canonicalHash(state)  → equal iff the STRUCTURE is equal (values, text, option
//                             contents, framework ids, animation classes all ignored).
//   - diffStates(a, b)      → the added / removed / changed controls between two states.
//
// Because the signature excludes all volatile data BY CONSTRUCTION (it only reads the
// stable structural fields), value changes and re-render noise produce the SAME hash and
// an EMPTY delta — which is exactly what stops the state space from exploding: "port =
// Mumbai" and "port = Chennai" are one state, and a React re-render is not a transition.

// One control's structural facts — deliberately no value/text/id/class noise.
export interface StructuralControl {
  locator: string; // the F1 stable locator (chain head) — the control's identity
  widgetClass: string; // 'text' | 'combobox' | 'checkbox' | …
  visible: boolean;
  enabled: boolean;
  required: boolean;
}

export interface StructuralState {
  stepKey: string; // wizard step / active tab / open dialog id (ordinal, stable). '' = base.
  controls: StructuralControl[];
}

export interface StateDelta {
  added: StructuralControl[]; // present in `to`, absent in `from`
  removed: StructuralControl[]; // present in `from`, absent in `to`
  changed: StructuralControl[]; // present in both, but a structural flag changed
}

// Per-control canonical signature. Only structural fields; '§' separates them and cannot
// occur in a locator/widgetClass we emit, so the join is unambiguous.
export function controlSig(c: StructuralControl): string {
  return [c.locator, c.widgetClass, c.visible ? 'v' : '-', c.enabled ? 'e' : '-', c.required ? 'r' : '-'].join('§');
}

// FNV-1a 32-bit — a small, dependency-free, deterministic hash that runs identically in
// Node and the browser (no crypto import needed for a structural fingerprint).
function fnv1a(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

// The canonical form of a state: stepKey + the SORTED per-control signatures. Sorting makes
// the hash order-invariant (DOM/extractor ordering must not change identity).
export function canonicalString(state: StructuralState): string {
  const body = state.controls.map(controlSig).sort().join('|');
  return `${state.stepKey}‖${body}`; // ‖ separates stepKey from the control body
}

export function canonicalHash(state: StructuralState): string {
  return fnv1a(canonicalString(state));
}

export function statesEqual(a: StructuralState, b: StructuralState): boolean {
  return canonicalHash(a) === canonicalHash(b);
}

// Structural diff by control IDENTITY (locator). `changed` catches a control that persists
// but flips a structural flag (visible/enabled/required) — e.g. a field becoming required,
// or disabled, or shown-in-place. A control the extractor drops when hidden shows up as
// `removed`; one it keeps with visible:false shows up as `changed`. Both are real signals.
export function diffStates(from: StructuralState, to: StructuralState): StateDelta {
  const fromById = new Map(from.controls.map((c) => [c.locator, c]));
  const toById = new Map(to.controls.map((c) => [c.locator, c]));

  const added = to.controls.filter((c) => !fromById.has(c.locator));
  const removed = from.controls.filter((c) => !toById.has(c.locator));
  const changed = to.controls.filter((c) => {
    const prev = fromById.get(c.locator);
    return prev !== undefined && controlSig(prev) !== controlSig(c);
  });

  return { added, removed, changed };
}

export function deltaIsEmpty(d: StateDelta): boolean {
  return d.added.length === 0 && d.removed.length === 0 && d.changed.length === 0;
}

// Total number of controls a delta touches — the raw "structural impact" magnitude the
// evidence-based explorer (§3) will weight.
export function deltaSize(d: StateDelta): number {
  return d.added.length + d.removed.length + d.changed.length;
}
