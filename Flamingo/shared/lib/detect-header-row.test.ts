import { describe, it, expect } from 'vitest';
import { detectHeaderRow } from './detect-header-row.js';

describe('detectHeaderRow — pure structural detection', () => {
  it('falls back to row 1 when the sheet is entirely regular (no front-matter)', () => {
    expect(detectHeaderRow([['A', 'B', 'C'], ['1', '2', '3']])).toBe(0);
  });

  it('skips a lone title row occupying only the first cell', () => {
    const grid = [['Report Title', '', '', ''], ['Col A', 'Col B', 'Col C', 'Col D'], ['1', '2', '3', '4'], ['5', '6', '7', '8']];
    expect(detectHeaderRow(grid)).toBe(1);
  });

  it('treats a row of bare numbers as data, not a header candidate', () => {
    const grid = [['Code', 'Name'], ['100', 'Alpha'], ['200', 'Beta']];
    expect(detectHeaderRow(grid)).toBe(0);
  });

  it('returns 0 for an empty grid input (no rows to scan)', () => {
    expect(detectHeaderRow([])).toBe(0);
  });

  it('detects the real header row in a Zoho-style Chart-of-Accounts export (title + grouping row above it)', () => {
    const grid = [
      ['CHART OF ACCOUNTS', '', '', ''],
      ['', 'Natural Account', 'Sub group', 'Group'],
      ['Account Code', 'Account Name', 'Account Type', 'Parent Code'],
      ['10000', 'Tangible Assets', 'Fixed Asset', ''],
      ['10100', 'Computer Equipment', 'Fixed Asset', '10000'],
    ];
    expect(detectHeaderRow(grid)).toBe(2);
  });
});

describe('detectHeaderRow — tie-breaking (a data row can tie the header on width)', () => {
  it('prefers the earlier row when a data row also has no PURELY-numeric cell (e.g. a hyphenated phone number)', () => {
    // "555-0100" fails the bare -digit(.digit)? pattern (internal hyphen), so
    // this data row is — like the real header — "label-like", and ties it in
    // width. The header must still win because it comes first.
    const grid = [
      ['Name', 'Email', 'Phone'],
      ['Alice', 'alice@example.com', '555-0100'],
    ];
    expect(detectHeaderRow(grid)).toBe(0);
  });
});
