// xlsx.ts's whole reason to exist: real-world exports often don't put the
// real column headers on row 1. These tests build workbooks in memory (via
// SheetJS's own aoa_to_sheet/write) rather than reading a file from disk, so
// they don't depend on any file existing outside the repo — but the "front
// matter above the real header" shape below is modeled directly on a real
// Zoho Books Chart-of-Accounts export (title row → sparse grouping row → real
// header row), the exact case that motivated detectHeaderRow in the first
// place.
import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { parseWorkbookBuffer, detectHeaderRow } from './xlsx.js';

function bufferFromRows(rows: unknown[][]): Buffer {
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Sheet1');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

describe('parseWorkbookBuffer — a plain sheet with headers on row 1', () => {
  it('reads headers and rows directly, no front-matter to skip', () => {
    const buf = bufferFromRows([
      ['Name', 'Email', 'Phone'],
      ['Alice', 'alice@example.com', '555-0100'],
      ['Bob', 'bob@example.com', '555-0101'],
    ]);
    const data = parseWorkbookBuffer(buf);
    expect(data.schema.map((f) => f.field)).toEqual(['Name', 'Email', 'Phone']);
    expect(data.rows).toEqual([
      { Name: 'Alice', Email: 'alice@example.com', Phone: '555-0100' },
      { Name: 'Bob', Email: 'bob@example.com', Phone: '555-0101' },
    ]);
  });
});

describe('parseWorkbookBuffer — a Zoho-style Chart-of-Accounts export (title + grouping row above the real header)', () => {
  const rows = [
    ['CHART OF ACCOUNTS', '', '', ''],
    ['', 'Natural Account', 'Sub group', 'Group'],
    ['Account Code', 'Account Name', 'Account Type', 'Parent Code'],
    ['10000', 'Tangible Assets', 'Fixed Asset', ''],
    ['10100', 'Computer Equipment', 'Fixed Asset', '10000'],
  ];

  it('detects the REAL header row, not row 1 (the title) or row 2 (the grouping row)', () => {
    expect(detectHeaderRow(rows.map((r) => r.map(String)))).toBe(2);
  });

  it('never produces SheetJS default "__EMPTY" column names from mis-reading the title row as header', () => {
    const data = parseWorkbookBuffer(bufferFromRows(rows));
    expect(data.schema.map((f) => f.field)).toEqual(['Account Code', 'Account Name', 'Account Type', 'Parent Code']);
    expect(data.schema.some((f) => f.field.startsWith('__EMPTY'))).toBe(false);
  });

  it('rows start after the real header, with correct values per column', () => {
    const data = parseWorkbookBuffer(bufferFromRows(rows));
    expect(data.rows).toEqual([
      { 'Account Code': '10000', 'Account Name': 'Tangible Assets', 'Account Type': 'Fixed Asset', 'Parent Code': '' },
      { 'Account Code': '10100', 'Account Name': 'Computer Equipment', 'Account Type': 'Fixed Asset', 'Parent Code': '10000' },
    ]);
  });

  it('infers a numeric-looking column as "string" when values are non-uniform (a real Account Code column)', () => {
    // Codes here are uniformly numeric, so this documents the OTHER branch:
    // once a single row breaks the pattern, the column is honestly "string".
    const mixed = [...rows, ['ACC-99', 'Odd One Out', 'Fixed Asset', '']];
    const data = parseWorkbookBuffer(bufferFromRows(mixed));
    expect(data.schema.find((f) => f.field === 'Account Code')?.type).toBe('string');
  });
});

describe('parseWorkbookBuffer — edge cases', () => {
  it('returns empty schema/rows for a sheet with no data at all', () => {
    const data = parseWorkbookBuffer(bufferFromRows([]));
    expect(data).toEqual({ schema: [], rows: [] });
  });

  it('excludes a trailing totals/notes row that has stray values but a blank first column (real Chart-of-Accounts export bug)', () => {
    // Modeled directly on COA-VW.xlsx: a reconciliation-by-entity block sits
    // below the real 344-row table, leaving Account Code/Account Name blank
    // but with numbers/entity names bleeding into the Category/Account Type
    // columns — those must never be treated as real accounts.
    const data = parseWorkbookBuffer(
      bufferFromRows([
        ['Account Code', 'Account Name', 'Account Type', 'Category'],
        ['10000', 'Tangible Assets', 'Fixed Asset', 'Asset'],
        ['', '', 'World ZONE', '1,500,000'],
      ]),
    );
    expect(data.rows).toEqual([{ 'Account Code': '10000', 'Account Name': 'Tangible Assets', 'Account Type': 'Fixed Asset', Category: 'Asset' }]);
  });

  it('skips a blank spacer row in the middle of the data', () => {
    const data = parseWorkbookBuffer(
      bufferFromRows([
        ['Name', 'Amount'],
        ['Alice', '10'],
        ['', ''],
        ['Bob', '20'],
      ]),
    );
    expect(data.rows).toEqual([
      { Name: 'Alice', Amount: '10' },
      { Name: 'Bob', Amount: '20' },
    ]);
  });
});
