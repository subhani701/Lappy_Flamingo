import { describe, it, expect } from 'vitest';
import type { CheckableRecipe } from '../types.js';
import { checkSuccess } from './check-success.js';

function recipe(overrides: Partial<CheckableRecipe['successCheck']> = {}): CheckableRecipe {
  return {
    successCheck: {
      confirmationRegex: '^BK-\\d+$',
      readFrom: '#region',
      mustContainText: [],
      errorMarkers: [],
      ...overrides,
    },
  };
}

describe('checkSuccess', () => {
  it('is UNKNOWN — not failed — when the confirmation region is not on the page at all', () => {
    document.body.innerHTML = ``;
    const result = checkSuccess(recipe());
    expect(result).toEqual({ ok: false, phase: 'unknown', reason: expect.stringContaining('#region is not on the page') });
  });

  it('confirms when the region holds a token matching the confirmation shape', () => {
    document.body.innerHTML = `<div id="region">Booking confirmed: BK-12345</div>`;
    const result = checkSuccess(recipe());
    expect(result).toEqual({ ok: true, phase: 'confirmed', confirmation: 'BK-12345' });
  });

  it('fails when the region is on the page but shows no matching confirmation', () => {
    document.body.innerHTML = `<div id="region">Please wait…</div>`;
    const result = checkSuccess(recipe());
    expect(result.ok).toBe(false);
    expect(result.phase).toBe('failed');
  });

  it('fails on an error marker even when a confirmation-shaped token is also present', () => {
    document.body.innerHTML = `<div id="region">Error: booking BK-12345 could not be saved</div>`;
    const result = checkSuccess(recipe({ errorMarkers: ['Error:'] }));
    expect(result).toEqual({ ok: false, phase: 'failed', reason: expect.stringContaining('error markers present') });
  });
});
