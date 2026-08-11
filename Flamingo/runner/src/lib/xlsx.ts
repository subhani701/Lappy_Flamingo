// Reads record data from an .xlsx workbook — the Excel-file counterpart to
// csv.ts, producing the exact same {schema, rows} shape so both plug into the
// same learner/dry-run/records pipeline interchangeably.
//
// Real-world exports rarely start their real column headers on row 1. A Zoho
// Books Chart-of-Accounts export, for instance, has a title row ("CHART OF
// ACCOUNTS"), then a sparse grouping row ("Natural Account", "Sub group", …),
// and only THEN the real header row ("Account Code", "Account Name", …).
// Assuming row 1 is always the header would silently produce garbage column
// names for exactly this common shape — so the header row is DETECTED
// structurally, never assumed to be row 1.

import { readFileSync } from 'node:fs';
import * as XLSX from 'xlsx';
import type { RecordField } from '../../../shared/recipe/recipe.js';
import { deriveField } from './record-fields.js';
import { detectHeaderRow } from '../../../shared/lib/detect-header-row.js';
import type { CsvData } from './csv.js';

export { detectHeaderRow };

export function readXlsx(path: string, sheetName?: string): CsvData {
  // Read the bytes ourselves rather than XLSX.readFile(path): the bundled ESM
  // build's own file-access shim doesn't reliably resolve every path shape
  // (seen failing on an absolute Windows path with forward slashes) — handing
  // it a Buffer sidesteps that entirely.
  return parseWorkbookBuffer(readFileSync(path), sheetName);
}

// Split out from readXlsx so tests can build a workbook in memory (via
// SheetJS's own aoa_to_sheet + write) instead of needing a real file on disk.
export function parseWorkbookBuffer(buffer: Buffer, sheetName?: string): CsvData {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const name = sheetName ?? workbook.SheetNames[0];
  if (!name) return { schema: [], rows: [] };
  const sheet = workbook.Sheets[name];
  if (!sheet) return { schema: [], rows: [] };

  // header:1 → a raw grid (array of arrays), so header detection sees the
  // sheet exactly as laid out, before SheetJS's own object-keying (which
  // would already have mis-keyed a front-matter row as the header).
  const grid = (XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false }) as unknown[][]).map((row) =>
    row.map((cell) => String(cell ?? '')),
  );
  if (grid.length === 0) return { schema: [], rows: [] };

  const headerIndex = detectHeaderRow(grid);
  const headers = grid[headerIndex]!.map((h, i) => h.trim() || `column_${i + 1}`);

  // A real export commonly trails off into a totals/notes block below the actual
  // table (e.g. a Chart-of-Accounts export's per-entity reconciliation summary) —
  // rows with numbers or stray labels in later columns but NOTHING in the first
  // (identifying) column. Those aren't records; requiring the first column to be
  // non-blank, not just "some cell", is what tells the two apart.
  const rows: Array<Record<string, string>> = grid
    .slice(headerIndex + 1)
    .filter((row) => (row[0] ?? '').trim() !== '')
    .map((row) => Object.fromEntries(headers.map((h, i) => [h, (row[i] ?? '').trim()])));

  const schema: RecordField[] = headers.map((field) => deriveField(field, rows));
  return { schema, rows };
}
