// G3 — pure parts: interaction enumeration, structural+behavioral impact, revert-target
// bookkeeping, coverage metric. Moved here from runner/src/exploration/ alongside the
// host-agnostic core these functions belong to — the runner's own
// structural-explorer.ts is now just a thin Playwright ExplorationHost adapter over
// this file, so this is where the actually-tested logic lives.
import { describe, it, expect } from 'vitest';
import { enumerateControlInteractions, computeImpact, toStructural, behavioralDiff, columnCovered, coverage, expandableEdges, isNavigationError, type ControlObs, type StructuralEdge } from './structural-explorer.js';
import type { ClassifiedControl } from '../model/form-model.js';
import type { StateDelta, StructuralControl } from '../model/form-state.js';

const cc = (over: Partial<ClassifiedControl>): ClassifiedControl =>
  ({ tag: 'input', accessibleName: 'X', locator: 'getByLabel:X', widgetClass: 'text', strategy: { action: 'fill', inputTier: 'native', supported: true }, ...over } as ClassifiedControl);
const obs = (over: Partial<ControlObs>): ControlObs => ({ locator: 'L', name: 'X', widgetClass: 'text', enabled: true, required: false, options: [], ...over });

describe('G7 — expandableEdges (evidence-gated second hop)', () => {
  const edge = (over: Partial<StructuralEdge> & { score: number }): StructuralEdge => ({
    interaction: { kind: 'select-option', locator: over.interaction?.locator ?? 'L', label: over.interaction?.label ?? 'Trig', value: over.interaction?.value ?? 'V' },
    delta: { added: [], removed: [], changed: [] },
    behavioral: [],
    impact: { structural: 0, behavioral: 0, novelty: 0, confidence: 1, score: over.score },
    revealed: over.revealed ?? ['getByLabel:Revealed'],
    depth: over.depth,
  });
  it('expands only high-impact, reversible, first-order edges that revealed new controls', () => {
    const high = edge({ score: 20, interaction: { kind: 'select-option', locator: 'A', label: 'Mode', value: 'Road' } });
    const low = edge({ score: 1, interaction: { kind: 'select-option', locator: 'B', label: 'X', value: 'y' } });
    const noReveal = edge({ score: 20, revealed: [], interaction: { kind: 'select-option', locator: 'C', label: 'Y', value: 'z' } });
    const out = expandableEdges([low, high, noReveal], new Set());
    expect(out.map((e) => e.interaction.label)).toEqual(['Mode']); // only the high-impact one with reveals
  });
  it('never expands an irreversible trigger', () => {
    const e = edge({ score: 20, interaction: { kind: 'select-option', locator: 'A', label: 'Incoterms', value: 'EXW' } });
    expect(expandableEdges([e], new Set(['Incoterms="EXW"']))).toEqual([]);
  });
  it('dedups a trigger seen twice, and skips already-depth-2 edges', () => {
    const e1 = edge({ score: 20, interaction: { kind: 'select-option', locator: 'A', label: 'Mode', value: 'Road' } });
    const e2 = edge({ score: 18, interaction: { kind: 'select-option', locator: 'A', label: 'Mode', value: 'Road' } });
    const d2 = edge({ score: 30, depth: 2, interaction: { kind: 'select-option', locator: 'Z', label: 'Deep', value: 'q' } });
    expect(expandableEdges([e1, e2, d2], new Set()).length).toBe(1);
  });
  it('orders by impact score (highest first)', () => {
    const a = edge({ score: 5, interaction: { kind: 'select-option', locator: 'A', label: 'A', value: '1' } });
    const b = edge({ score: 30, interaction: { kind: 'select-option', locator: 'B', label: 'B', value: '1' } });
    expect(expandableEdges([a, b], new Set()).map((e) => e.interaction.label)).toEqual(['B', 'A']);
  });
});

describe('G3 — enumerateControlInteractions', () => {
  it('checkbox → one toggle', () => {
    expect(enumerateControlInteractions([cc({ widgetClass: 'checkbox', accessibleName: 'Hazardous' })])[0]!.kind).toBe('toggle');
  });
  it('segmented group → select-option per option minus the active one, with revertValue', () => {
    const its = enumerateControlInteractions([cc({ widgetClass: 'button-group', accessibleName: 'Direction', options: ['Import', 'Export', 'Cross Trade'], value: 'Import' })]);
    expect(its.map((i) => i.value)).toEqual(['Export', 'Cross Trade']);
    expect(its[0]!.revertValue).toBe('Import');
  });
  it('async combobox is NOT enumerated (G7)', () => {
    expect(enumerateControlInteractions([cc({ widgetClass: 'async-search-select', accessibleName: 'Origin' })])).toEqual([]);
  });
  it('text/number produce nothing', () => {
    expect(enumerateControlInteractions([cc({ widgetClass: 'text' }), cc({ widgetClass: 'number' })])).toEqual([]);
  });
});

describe('G3 — computeImpact (structural + behavioral + novelty)', () => {
  const delta = (over: Partial<StateDelta>): StateDelta => ({ added: [], removed: [], changed: [], ...over });
  const ctl = (locator: string): StructuralControl => ({ locator, widgetClass: 'text', visible: true, enabled: true, required: false });

  it('scores magnitude + 2×novelty + behavioral', () => {
    const d = delta({ added: [ctl('a'), ctl('b')], changed: [ctl('c')] });
    const imp = computeImpact(d, [{ locator: 'p', fromCount: 5, toCount: 9 }], new Set(['c']));
    expect(imp.structural).toBe(3);
    expect(imp.novelty).toBe(2);
    expect(imp.behavioral).toBe(1);
    expect(imp.score).toBe(3 + 2 * 2 + 1);
  });
  it('inert interaction scores 0', () => {
    expect(computeImpact(delta({}), [], new Set()).score).toBe(0);
  });
});

describe('G3 — behavioralDiff (option-source dependency, e.g. Country→Port)', () => {
  it('a persisting control whose option-set changed → behavioral change', () => {
    const before = new Map([['getByLabel:Port', obs({ locator: 'getByLabel:Port', options: ['Mumbai', 'Chennai'] })]]);
    const after = new Map([['getByLabel:Port', obs({ locator: 'getByLabel:Port', options: ['New York', 'LA', 'Miami'] })]]);
    const bd = behavioralDiff(before, after);
    expect(bd).toEqual([{ locator: 'getByLabel:Port', fromCount: 2, toCount: 3 }]);
  });
  it('identical option-sets → no behavioral change', () => {
    const m = new Map([['L', obs({ options: ['a', 'b'] })]]);
    expect(behavioralDiff(m, new Map([['L', obs({ options: ['a', 'b'] })]]))).toEqual([]);
  });
});

describe('G3 — coverage metric (approximate name-match, not the LLM binding)', () => {
  it('matches a column to a control by token overlap', () => {
    expect(columnCovered('Preferred_Airline', ['Preferred Airline'])).toBe(true);
    expect(columnCovered('Transit_Port', ['Transit Port'])).toBe(true);
    expect(columnCovered('Cargo_Value', ['Cargo Value *'])).toBe(true);
  });
  it('does not match unrelated names', () => {
    expect(columnCovered('IMO_Class', ['Contact Name', 'Department'])).toBe(false);
  });
  it('coverage counts matched columns', () => {
    const cov = coverage(['Transit_Port', 'Remarks', 'Cargo_Value', 'IMO_Class'], ['Transit Port', 'Remarks', 'Cargo Value *']);
    expect(cov.matched).toBe(3);
    expect(cov.total).toBe(4);
    expect(cov.pct).toBeCloseTo(0.75);
  });
});

// The fix for a real, previously-silent bug: a probe that causes a real page
// navigation used to fall into the same generic catch as "trigger did
// nothing", so `aborted` never got set and the operator never learned
// exploration had derailed onto a different page.
describe('isNavigationError — distinguishes a real navigation from an ordinary probe failure', () => {
  it('recognises the exact message Playwright throws for a torn-down execution context', () => {
    expect(isNavigationError(new Error('Execution context was destroyed, most likely because of a navigation.'))).toBe(true);
  });
  it('recognises a closed-target error', () => {
    expect(isNavigationError(new Error('Target closed'))).toBe(true);
  });
  it('recognises the extension-side equivalent (content script torn down by navigation)', () => {
    expect(isNavigationError(new Error('Extension context invalidated.'))).toBe(true);
  });
  it('does not misclassify an ordinary click/timeout failure', () => {
    expect(isNavigationError(new Error('Timeout 1500ms exceeded while waiting for element'))).toBe(false);
  });
  it('does not misclassify a non-Error throw', () => {
    expect(isNavigationError('not clickable')).toBe(false);
    expect(isNavigationError(undefined)).toBe(false);
  });
});

describe('G3 — toStructural', () => {
  it('maps an observation to structural facts', () => {
    expect(toStructural(obs({ locator: 'L', widgetClass: 'aria-combobox', enabled: false, required: true }))).toEqual({
      locator: 'L',
      widgetClass: 'aria-combobox',
      visible: true,
      enabled: false,
      required: true,
    });
  });
});
