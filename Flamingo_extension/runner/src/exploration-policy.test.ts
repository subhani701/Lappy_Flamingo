// G2 — control classification + per-class policy + effect-partition stability.
import { describe, it, expect } from 'vitest';
import {
  classifyExploration,
  newPartition,
  observeEffect,
  isStable,
  distinctEffects,
  type ControlSignals,
} from '../../shared/exploration-policy.js';

const sig = (over: Partial<ControlSignals>): ControlSignals => ({ widgetClass: 'aria-combobox', optionCount: 0, isAsync: false, name: '', ...over });

describe('G2 — classification → policy', () => {
  it('small static list → small-finite, explore ALL', () => {
    const d = classifyExploration(sig({ widgetClass: 'native-select', optionCount: 5, name: 'Shipment Type' }));
    expect(d.class).toBe('small-finite');
    expect(d.policy.kind).toBe('explore-all');
    expect(d.policy.maxProbes).toBe(5);
  });

  it('binary checkbox → small-finite (2 states)', () => {
    const d = classifyExploration(sig({ widgetClass: 'checkbox', name: 'Hazardous' }));
    expect(d.class).toBe('small-finite');
    expect(d.policy.maxProbes).toBe(2);
  });

  it('async/server-backed search → async-search, contract-only (never enumerate)', () => {
    const d = classifyExploration(sig({ widgetClass: 'async-search-select', optionCount: 0, isAsync: true, name: 'Origin Search ports...' }));
    expect(d.class).toBe('async-search');
    expect(d.policy.kind).toBe('contract-only');
  });

  it('a combobox with NO in-DOM options is treated as async (options appear on type)', () => {
    const d = classifyExploration(sig({ widgetClass: 'aria-combobox', optionCount: 0, name: 'Preferred Carrier' }));
    expect(d.class).toBe('async-search');
    expect(d.policy.suspectBranching).toBe(false); // a reference-y async list — contract only
  });

  it('a BRANCHING async control (Load Type) is async but flagged suspectBranching → G3 must structurally probe its values', () => {
    const d = classifyExploration(sig({ widgetClass: 'aria-combobox', optionCount: 0, name: 'Load Type' }));
    expect(d.class).toBe('async-search');
    expect(d.policy.kind).toBe('contract-only');
    expect(d.policy.suspectBranching).toBe(true); // "Type" ⇒ its values re-render structure
  });

  it('large reference list (Country) → reference-data, stability short-circuit (short K)', () => {
    const d = classifyExploration(sig({ widgetClass: 'native-select', optionCount: 195, name: 'Country of Origin' }));
    expect(d.class).toBe('reference-data');
    expect(d.policy.kind).toBe('stability-shortcircuit');
    expect(d.policy.stabilityK).toBe(3);
    expect(d.policy.maxProbes).toBeLessThanOrEqual(40);
  });

  it('large BRANCHING-suspect list (Load Type) → try all (budgeted), suspectBranching', () => {
    const d = classifyExploration(sig({ widgetClass: 'aria-combobox', optionCount: 30, name: 'Load Type / Mode of Shipment' }));
    expect(d.policy.kind).toBe('explore-all');
    expect(d.policy.suspectBranching).toBe(true);
  });

  it('large generic list → large-finite, cluster-by-effect', () => {
    const d = classifyExploration(sig({ widgetClass: 'native-select', optionCount: 50, name: 'Something Miscellaneous' }));
    expect(d.class).toBe('large-finite');
    expect(d.policy.kind).toBe('cluster-by-effect');
  });

  it('plain text/number → non-list, skip value exploration', () => {
    expect(classifyExploration(sig({ widgetClass: 'text', name: 'Notes' })).policy.kind).toBe('skip');
    expect(classifyExploration(sig({ widgetClass: 'number', name: 'Weight' })).class).toBe('non-list');
  });
});

describe('G2 — effect-partition stability (deterministic stop)', () => {
  it('stops after K consecutive probes add no NEW effect', () => {
    let p = newPartition();
    // three distinct structural effects, then inert repeats
    for (const h of ['a', 'b', 'c']) p = observeEffect(p, h);
    expect(distinctEffects(p)).toBe(3);
    expect(isStable(p, 3)).toBe(false);
    p = observeEffect(p, 'a'); // seen
    p = observeEffect(p, 'b'); // seen
    expect(isStable(p, 3)).toBe(false);
    p = observeEffect(p, 'a'); // 3rd consecutive inert
    expect(isStable(p, 3)).toBe(true);
  });

  it('a NEW effect resets the inert counter (never stops early on a late brancher)', () => {
    let p = newPartition();
    p = observeEffect(p, 'inert');
    p = observeEffect(p, 'inert');
    expect(p.consecutiveInert).toBe(1); // first was new (added), second inert
    p = observeEffect(p, 'inert');
    expect(isStable(p, 2)).toBe(true);
    p = observeEffect(p, 'BRANCH!'); // a late structural value
    expect(p.consecutiveInert).toBe(0);
    expect(isStable(p, 2)).toBe(false);
    expect(distinctEffects(p)).toBe(2);
  });

  it('empty delta is itself one effect class', () => {
    let p = newPartition();
    p = observeEffect(p, 'EMPTY');
    expect(distinctEffects(p)).toBe(1);
  });
});
