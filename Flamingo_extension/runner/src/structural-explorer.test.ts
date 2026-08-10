// G3 — pure parts: interaction enumeration, structural+behavioral impact, revert-target
// bookkeeping, coverage metric.
import { describe, it, expect } from 'vitest';
import { enumerateControlInteractions, computeImpact, toStructural, behavioralDiff, columnCovered, coverage, type ControlObs } from './structural-explorer.js';
import type { ClassifiedControl } from '../../shared/form-model.js';
import type { StateDelta, StructuralControl } from '../../shared/form-state.js';

const cc = (over: Partial<ClassifiedControl>): ClassifiedControl =>
  ({ tag: 'input', accessibleName: 'X', locator: 'getByLabel:X', widgetClass: 'text', strategy: { action: 'fill', inputTier: 'native', supported: true }, ...over } as ClassifiedControl);
const obs = (over: Partial<ControlObs>): ControlObs => ({ locator: 'L', name: 'X', widgetClass: 'text', enabled: true, required: false, options: [], ...over });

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
