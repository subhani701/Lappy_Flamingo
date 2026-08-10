// Phase A — proof the verify gate's TRUTH SIGNAL is real (§5.2, invariant #2).
// A ✓ must mean read-back matched the row's value under the step's match mode —
// never merely "the field is non-empty". This tests the foundation (verifyMatch)
// and the three-state classification the ratify gate uses.
import { describe, it, expect } from 'vitest';
import { verifyMatch } from '../../shared/widget-strategies.js';
import type { Step } from '../../shared/recipe.js';

const combo = (over: Partial<Step> = {}): Step =>
  ({
    id: 'industry',
    bindsTo: 'Industry',
    locator: { primary: 'getByLabel:Industry', fallbacks: [] },
    action: 'combobox',
    idempotent: true,
    required: true,
    inputTier: 'native',
    verify: { readBack: 'value', match: 'contains', normalize: 'none' },
    ...over,
  }) as Step;

// Mirrors ratify.ts verifyState (kept in sync; the classification is trivial).
function verifyState(step: Step, want: string, got: string): 'verified' | 'unverified' | 'failed' | 'na' {
  if (want === '') return 'na';
  if (got === '') return step.required === false ? 'na' : 'failed';
  return verifyMatch(step, got, want) ? 'verified' : 'unverified';
}

describe('Phase A — verify gate truth signal', () => {
  it('the B1 bug: a combobox that lands the WRONG option is NOT verified', () => {
    // The exact regression: row said "Corporate Offices", widget committed "Automobiles".
    expect(verifyMatch(combo(), 'Automobiles', 'Corporate Offices')).toBe(false);
    expect(verifyState(combo(), 'Corporate Offices', 'Automobiles')).toBe('unverified');
  });

  it('the right value verifies', () => {
    expect(verifyState(combo(), 'Corporate Offices', 'Corporate Offices')).toBe('verified');
    expect(verifyState(combo(), 'Corporate Offices', 'Corporate Offices (98)')).toBe('verified'); // contains
  });

  it('a required field left empty is FAILED, not a pass', () => {
    expect(verifyState(combo(), 'Corporate Offices', '')).toBe('failed');
  });

  it('a conditional (required:false) field absent on this row is n/a, not failed', () => {
    expect(verifyState(combo({ required: false }), 'Sudeeksha', '')).toBe('na');
  });

  it('a column with no data for this row is n/a', () => {
    expect(verifyState(combo(), '', '')).toBe('na');
  });

  it('the ratify HARD GATE flags every unverified required step', () => {
    const steps = [combo({ id: 'a', bindsTo: 'A' }), combo({ id: 'b', bindsTo: 'B' }), combo({ id: 'c', bindsTo: 'C', required: false })];
    const record: Record<string, string> = { A: 'Corporate Offices', B: 'Corporate Offices', C: 'x' };
    const held = new Map([['a', 'Corporate Offices'], ['b', 'Automobiles'], ['c', '']]);
    const unverified = steps.filter((s) => {
      if (s.required === false || !s.bindsTo) return false;
      const want = String(record[s.bindsTo] ?? '');
      return want !== '' && !verifyMatch(s, held.get(s.id) ?? '', want);
    });
    expect(unverified.map((s) => s.id)).toEqual(['b']); // only the wrong-value required step; conditional 'c' exempt
  });
});
