import { describe, it, expect } from 'vitest';
import { halted, displayValue } from './types.js';
import type { Step } from '../../../shared/recipe.js';

describe('halted', () => {
  it('builds a FillResult in the halted phase, carrying the given steps and reason', () => {
    const steps = [{ id: 'a', action: 'fill' as const, ok: true }];
    const result = halted(steps, 'submit button not found');
    expect(result).toEqual({ ok: false, phase: 'halted', steps, reason: 'submit button not found' });
  });
});

describe('displayValue', () => {
  it('renders a check action as Yes/No', () => {
    const step = { action: 'check' } as Step;
    expect(displayValue(step, true)).toBe('Yes');
    expect(displayValue(step, false)).toBe('No');
  });
  it('stringifies any other action\'s value', () => {
    const step = { action: 'fill' } as Step;
    expect(displayValue(step, 42)).toBe('42');
  });
});
