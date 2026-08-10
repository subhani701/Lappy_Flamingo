// G3 structural exploration — the PURE core (Design-Time Form Compiler,
// EXPLORATION-ENGINE-DESIGN.md §3–§6). Everything here is transport-agnostic and
// DOM-free so it is shared verbatim by BOTH design-time drivers:
//   - the CDP runner  (runner/src/structural-explorer.ts) over Playwright, and
//   - the extension    (extension/learn/structural.ts) over the content script.
// The live drive loop (apply → wait → diff → revert) lives in each driver; the
// enumeration, impact scoring, behavioral diff and coverage metric live here and
// are unit-tested offline (runner/src/structural-explorer.test.ts).

import type { ClassifiedControl } from './form-model.js';
import { classifyExploration } from './exploration-policy.js';
import { deltaSize, type StructuralControl, type StateDelta } from './form-state.js';

export interface Interaction {
  kind: 'toggle' | 'select-option';
  locator: string;
  label: string;
  value?: string;
  revertValue?: string;
}

// One control's full observation (structural + behavioral).
export interface ControlObs {
  locator: string;
  name: string;
  widgetClass: string;
  enabled: boolean;
  required: boolean;
  options: string[]; // for behavioral (option-set) diffing
}

// A behavioral change = a control that PERSISTS (same locator, same structural sig)
// but whose option-set changed — the Country→Port class of dependency.
export interface BehavioralChange {
  locator: string;
  fromCount: number;
  toCount: number;
}

export interface Impact {
  structural: number; // magnitude of the structural delta
  behavioral: number; // # controls whose option-set changed
  novelty: number; // # revealed controls not seen before
  confidence: number; // 0..1 (G3: single observation ⇒ 1; G7 adds reproducibility)
  score: number;
}

export interface StructuralEdge {
  interaction: Interaction;
  delta: StateDelta;
  behavioral: BehavioralChange[];
  impact: Impact;
  revealed: string[];
}

export interface ExplorationMetrics {
  attempted: number;
  structuralChanges: number; // interactions with a non-empty structural delta
  behavioralChanges: number; // interactions with a behavioral change
  edges: number;
  baseControls: number;
  newControls: number; // revealed beyond base
  mergedControls: number;
  irreversible: number;
  reverted: number; // interactions proven restored (post-revert hash == pre-probe hash)
  driftFromBaseAtEnd: boolean;
}

export interface ExplorationTrace {
  base: ControlObs[];
  merged: ControlObs[];
  edges: StructuralEdge[];
  irreversible: Array<{ label: string; reason: string }>;
  skipped: Array<{ label: string; reason: string }>;
  metrics: ExplorationMetrics;
  aborted?: string;
}

export function toStructural(c: ControlObs): StructuralControl {
  return { locator: c.locator, widgetClass: c.widgetClass, visible: true, enabled: c.enabled, required: c.required };
}

// A stable identity for "this locator driven to this value" — shared by F3
// (learn/orchestrator.ts's exploreReveals) and G3 (learn/structural.ts's
// exploreStructural) so the two passes can recognise when they'd be about to
// drive+revert the SAME interaction a second time. Without this, both passes
// independently re-enumerate and re-drive largely the same
// checkbox/native-select/button-group/radio-group candidates every learn run
// — roughly 2x redundant live-DOM mutation for no additional information.
export function interactionKey(locator: string, value?: string): string {
  return `${locator}::${value ?? ''}`;
}

// Enumerate the tractable, reversible interactions from a classified capture:
// checkboxes (toggle) and small-finite option sets (each non-active option).
// Async / large / reference-data controls are deferred to G7 — never enumerated
// here, so we never try to type into an unbounded search space during learning.
export function enumerateControlInteractions(controls: ClassifiedControl[]): Interaction[] {
  const out: Interaction[] = [];
  for (const c of controls) {
    const decision = classifyExploration({
      widgetClass: c.widgetClass,
      optionCount: c.options?.length ?? 0,
      isAsync: c.widgetClass === 'async-search-select',
      name: `${c.accessibleName ?? ''} ${c.placeholder ?? ''}`,
    });
    if (c.widgetClass === 'checkbox') {
      out.push({ kind: 'toggle', locator: c.locator, label: c.accessibleName });
      continue;
    }
    if (decision.policy.kind === 'explore-all' && (c.options?.length ?? 0) > 0) {
      const active = c.value;
      for (const value of c.options!) {
        if (value === active) continue;
        out.push({ kind: 'select-option', locator: c.locator, label: c.accessibleName, value, revertValue: active });
      }
    }
    // async / cluster / skip → not enumerated here (G7).
  }
  return out;
}

// Behavioral diff: persisting controls (same locator) whose option-set changed.
export function behavioralDiff(before: Map<string, ControlObs>, after: Map<string, ControlObs>): BehavioralChange[] {
  const out: BehavioralChange[] = [];
  for (const [locator, b] of before) {
    const a = after.get(locator);
    if (!a) continue;
    const bo = b.options.join('␟');
    const ao = a.options.join('␟');
    if (bo !== ao) out.push({ locator, fromCount: b.options.length, toCount: a.options.length });
  }
  return out;
}

export function computeImpact(delta: StateDelta, behavioral: BehavioralChange[], knownLocators: Set<string>): Impact {
  const structural = deltaSize(delta);
  const behavioralN = behavioral.length;
  const novelty = delta.added.filter((a) => !knownLocators.has(a.locator)).length;
  const confidence = 1;
  const score = structural + 2 * novelty + behavioralN;
  return { structural, behavioral: behavioralN, novelty, confidence, score };
}

// Approximate deterministic name-match coverage (NOT the LLM binding — a metric
// only): a CSV column is "covered" if some control name shares strong token overlap.
const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export function columnCovered(column: string, controlNames: string[]): boolean {
  const col = norm(column);
  if (!col) return false;
  const tokens = col.split(' ').filter((t) => t.length > 2);
  return controlNames.some((cn) => {
    const c = norm(cn);
    if (!c) return false;
    if (c.includes(col) || col.includes(c)) return true;
    const strong = tokens.filter((t) => c.includes(t)).length;
    return tokens.length > 0 && strong >= Math.ceil(tokens.length / 2);
  });
}
export function coverage(columns: string[], controlNames: string[]): { matched: number; total: number; pct: number } {
  const matched = columns.filter((col) => columnCovered(col, controlNames)).length;
  return { matched, total: columns.length, pct: columns.length ? matched / columns.length : 0 };
}
