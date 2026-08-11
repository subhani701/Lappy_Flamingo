// Records (§9.3) — the stand-in for Voltus's real record database. A "record"
// is one CSV row; the recipe (learned separately) maps form fields onto its
// columns. Records are portal- AND form-scoped: a form is only offered rows it
// can actually fill, i.e. rows from a CSV whose columns cover every field the
// recipe binds. That is what keeps the New Suspect form from being handed an
// Enquiry row whose columns it cannot use.

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'csv-parse/sync';
import * as XLSX from 'xlsx';
import { detectHeaderRow } from '../../../../shared/lib/detect-header-row.js';
import { config } from '../../lib/config.js';
import { readRecipe } from '../recipe-store.js';

// Same guard the recipe store uses — ids become path segments, so anything
// outside [a-z0-9-] is refused before it can traverse the filesystem.
const VALID_ID = /^[a-z0-9-]+$/;

export interface RecordSummary {
  recordId: string;
  label: string;
}

interface LoadedRecord {
  recordId: string;
  label: string;
  row: Record<string, string>;
}

// A file/column name → a safe, stable id fragment ([a-z0-9-]).
function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function readCsvRows(file: string): Array<Record<string, string>> {
  return parse(readFileSync(file, 'utf8'), {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
  }) as Array<Record<string, string>>;
}

// The Excel counterpart to readCsvRows — same header-row auto-detection the
// design-time learner uses (shared/lib/detect-header-row.ts), since a record
// source like a Chart-of-Accounts export routinely has a title/grouping row
// above the real column headers, not headers on row 1.
function readXlsxRows(file: string): Array<Record<string, string>> {
  const workbook = XLSX.read(readFileSync(file), { type: 'buffer' });
  const sheet = workbook.Sheets[workbook.SheetNames[0]!];
  if (!sheet) return [];
  const grid = (XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false }) as unknown[][]).map((row) =>
    row.map((cell) => String(cell ?? '')),
  );
  if (grid.length === 0) return [];
  const headerIndex = detectHeaderRow(grid);
  const headers = grid[headerIndex]!.map((h, i) => h.trim() || `column_${i + 1}`);
  // Same rule as xlsx.ts's parseWorkbookBuffer: a trailing totals/notes block
  // (stray numbers/labels in later columns, nothing in the identifying first
  // column) is not a record — require the first column, not just "some cell".
  return grid
    .slice(headerIndex + 1)
    .filter((row) => (row[0] ?? '').trim() !== '')
    .map((row) => Object.fromEntries(headers.map((h, i) => [h, (row[i] ?? '').trim()])));
}

// Every row this form can fill, across all compatible CSVs in the portal's data
// dir. Deterministic recordIds (`<csv-slug>-<rowIndex>`) so a stored selection
// still resolves on the next popup open.
async function loadRecordsForForm(portalId: string, formId: string): Promise<LoadedRecord[]> {
  if (!VALID_ID.test(portalId) || !VALID_ID.test(formId)) return [];

  // The recipe tells us which columns the form actually consumes.
  const recipe = await readRecipe(portalId, formId);
  const needed = recipe.steps
    .map((step) => step.bindsTo)
    .filter((column): column is string => Boolean(column));

  const dataDir = path.join(config.portalsDir, portalId, 'data');
  let files: string[];
  try {
    files = readdirSync(dataDir).filter((file) => /\.(csv|xlsx)$/i.test(file));
  } catch {
    return []; // no data dir yet — no records, not an error
  }

  const records: LoadedRecord[] = [];
  for (const file of files.sort()) {
    let rows: Array<Record<string, string>>;
    try {
      rows = file.toLowerCase().endsWith('.xlsx') ? readXlsxRows(path.join(dataDir, file)) : readCsvRows(path.join(dataDir, file));
    } catch {
      continue; // a malformed file is skipped, not fatal for the others
    }
    const first = rows[0];
    if (!first) continue;

    // Compatible = this file can supply every column the form binds.
    const headers = new Set(Object.keys(first));
    if (!needed.every((column) => headers.has(column))) continue;

    const base = slug(file.replace(/\.(csv|xlsx)$/i, ''));
    const labelColumn = Object.keys(first)[0] ?? 'recordId';
    rows.forEach((row, index) => {
      records.push({
        recordId: `${base}-${index}`,
        label: (row[labelColumn] ?? '').trim() || `${base} row ${index + 1}`,
        row,
      });
    });
  }
  return records;
}

export async function listRecords(portalId: string, formId: string): Promise<RecordSummary[]> {
  const records = await loadRecordsForForm(portalId, formId);
  return records.map(({ recordId, label }) => ({ recordId, label }));
}

export async function getRecord(
  portalId: string,
  formId: string,
  recordId: string,
): Promise<Record<string, string> | null> {
  const records = await loadRecordsForForm(portalId, formId);
  return records.find((record) => record.recordId === recordId)?.row ?? null;
}
