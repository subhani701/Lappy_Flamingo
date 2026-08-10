// dedupeStepsByLocator — keeps a runnable draft when two controls fuse to one
// locator (real on the Enquiry form: two "Category" selects, two number fields
// defaulting to placeholder "0"). Keep the first, drop + report the rest.

import { describe, it, expect } from 'vitest';
import { dedupeStepsByLocator } from '../../shared/coverage.js';
import type { Step } from '../../shared/recipe.js';

const step = (id: string, primary: string, bindsTo?: string): Step =>
  ({
    id,
    ...(bindsTo ? { bindsTo } : {}),
    locator: { primary, fallbacks: [] },
    action: 'fill',
    idempotent: true,
    required: true,
    inputTier: 'native',
  }) as Step;

describe('dedupeStepsByLocator', () => {
  it('keeps the first of a colliding pair and drops the rest', () => {
    const { steps, dropped } = dedupeStepsByLocator([
      step('category', 'getByLabel:Category', 'category'),
      step('shipper', 'getByLabel:Shipper', 'shipper'),
      step('category-1', 'getByLabel:Category', 'category-2'),
      step('new-enquiry-new', 'input[placeholder="0"]', 'a'),
      step('gross', 'input[placeholder="0"]', 'b'),
    ]);
    expect(steps.map((s) => s.id)).toEqual(['category', 'shipper', 'new-enquiry-new']);
    expect(dropped.map((d) => d.id)).toEqual(['category-1', 'gross']);
    expect(dropped[0]).toMatchObject({ id: 'category-1', primary: 'getByLabel:Category', owner: 'category', column: 'category-2' });
  });

  it('leaves a clean step set untouched', () => {
    const input = [step('a', 'getByLabel:A'), step('b', 'getByLabel:B')];
    const { steps, dropped } = dedupeStepsByLocator(input);
    expect(steps).toHaveLength(2);
    expect(dropped).toHaveLength(0);
  });

  it('produces a set with no duplicate primaries (draft schema will accept it)', () => {
    const { steps } = dedupeStepsByLocator([
      step('x', 'css:#dup'),
      step('y', 'css:#dup'),
      step('z', 'css:#dup'),
    ]);
    const primaries = steps.map((s) => s.locator.primary);
    expect(new Set(primaries).size).toBe(primaries.length);
    expect(steps).toHaveLength(1);
  });
});
