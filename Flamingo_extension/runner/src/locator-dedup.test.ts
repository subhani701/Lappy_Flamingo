// disambiguateDuplicateLocators — repeated fields that fuse to one on-page label
// (Accounting 1-4; the same field in an AR and an AP section) must each get a UNIQUE
// positional locator, so none are dropped as duplicates and each resolves to its own
// control at run time. This was the dominant failure in the hrms/ar2 + automation/ar2
// learn reports (every clone shared getByLabel:Accounting → only one survived).

import { describe, it, expect } from 'vitest';
import { disambiguateDuplicateLocators } from '../../shared/locator-ladder.js';

describe('disambiguateDuplicateLocators', () => {
  it('rewrites colliding getByLabel primaries to positional getByLabelNth, in order', () => {
    const controls = [
      { locator: 'getByLabel:Accounting' },
      { locator: 'getByLabel:Accounting' },
      { locator: 'getByLabel:Accounting' },
      { locator: 'getByLabel:Accounting' },
    ];
    disambiguateDuplicateLocators(controls);
    expect(controls.map((c) => c.locator)).toEqual([
      'getByLabelNth:Accounting|1',
      'getByLabelNth:Accounting|2',
      'getByLabelNth:Accounting|3',
      'getByLabelNth:Accounting|4',
    ]);
    // all unique now
    expect(new Set(controls.map((c) => c.locator)).size).toBe(4);
  });

  it('leaves a unique label untouched', () => {
    const controls = [{ locator: 'getByLabel:Master Air Waybill' }, { locator: 'getByLabel:Remarks' }];
    disambiguateDuplicateLocators(controls);
    expect(controls.map((c) => c.locator)).toEqual(['getByLabel:Master Air Waybill', 'getByLabel:Remarks']);
  });

  it('handles the AR/AP twin case (each field appears twice)', () => {
    const controls = [
      { locator: 'getByLabel:Contact Profile' },
      { locator: 'getByLabel:Sales Person' },
      { locator: 'getByLabel:Contact Profile' },
      { locator: 'getByLabel:Sales Person' },
    ];
    disambiguateDuplicateLocators(controls);
    expect(controls.map((c) => c.locator)).toEqual([
      'getByLabelNth:Contact Profile|1',
      'getByLabelNth:Sales Person|1',
      'getByLabelNth:Contact Profile|2',
      'getByLabelNth:Sales Person|2',
    ]);
  });

  it('does not touch composite (button-group) controls, and leaves non-label duplicates for the gate', () => {
    const controls = [
      { locator: 'getByLabel:X', composite: 'button-group' as const },
      { locator: 'getByLabel:X', composite: 'button-group' as const },
      { locator: 'input[placeholder="0"]' },
      { locator: 'input[placeholder="0"]' },
    ];
    disambiguateDuplicateLocators(controls);
    // composites keep their group locator; CSS duplicates are left as-is (dedupe + report handle them)
    expect(controls.map((c) => c.locator)).toEqual(['getByLabel:X', 'getByLabel:X', 'input[placeholder="0"]', 'input[placeholder="0"]']);
  });
});
