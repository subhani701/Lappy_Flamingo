// F5 — masked phone verify. The live dry-run showed "+91 9876543210" reformatted
// by the field mask to "098765 43210" (country code dropped, leading zero added).
// The same local number 9876543210 must verify true.
import { describe, it, expect } from 'vitest';
import { verifyMatch } from '../../shared/widget-strategies.js';
import { classifyControl, type RawControl } from '../../shared/form-model.js';
import type { Step } from '../../shared/recipe.js';

const phoneStep = { verify: { readBack: 'value', match: 'contains', normalize: 'phone' } } as unknown as Step;

describe('F5 — phone verify tolerates masks / country codes', () => {
  it('the exact live case: +91 9876543210 vs mask 098765 43210', () => {
    expect(verifyMatch(phoneStep, '098765 43210', '+91 9876543210')).toBe(true);
  });
  it('plain equal, and country-code-only difference', () => {
    expect(verifyMatch(phoneStep, '9876543210', '9876543210')).toBe(true);
    expect(verifyMatch(phoneStep, '+1 (415) 555-0199', '4155550199')).toBe(true);
  });
  it('a genuinely different number still fails', () => {
    expect(verifyMatch(phoneStep, '098765 43210', '+91 1234567890')).toBe(false);
  });
  it('classifier attaches the phone verify to a phone-named field', () => {
    const c = classifyControl({ tag: 'input', accessibleName: 'Phone', placeholder: 'Enter phone number', locator: 'x' } as RawControl);
    expect(c.strategy.verify?.normalize).toBe('phone');
  });
  it('a non-phone text field gets no phone verify', () => {
    const c = classifyControl({ tag: 'input', accessibleName: 'Email', placeholder: 'Enter email address', locator: 'x' } as RawControl);
    expect(c.strategy.verify).toBeUndefined();
  });
});
