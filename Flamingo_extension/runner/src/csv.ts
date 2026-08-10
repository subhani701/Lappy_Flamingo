// Reads the record data straight from a CSV — the same way a data-driven
// Playwright test does. The CSV row IS the record; the recipe (learned
// separately) supplies the field→column mapping.
//
// Produces two things the learner needs:
//   - the record SCHEMA (field names + inferred types + a sample value), sent
//     to /map-fields so the model can map form fields onto record fields;
//   - the record ROWS themselves, one of which drives a dry-run fill.
//
// Types are inferred from the observed values, never guessed. A column that is
// empty in every row is honestly reported as "unknown" — its type is
// unobservable, exactly as the source analysis flags.

import { readFileSync } from 'node:fs';
import { parse } from 'csv-parse/sync';
import type { RecordField } from '../../shared/recipe.js';

export interface CsvData {
  schema: RecordField[];
  rows: Array<Record<string, string>>;
}

export function readCsv(path: string): CsvData {
  const text = readFileSync(path, 'utf8');

  // RFC4180 quoting (quotes around embedded commas) is handled by the parser.
  const rows = parse(text, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
  }) as Array<Record<string, string>>;

  if (rows.length === 0) {
    return { schema: [], rows: [] };
  }

  const headers = Object.keys(rows[0] ?? {});
  const schema = headers.map((field) => deriveField(field, rows));

  return { schema, rows };
}

function deriveField(field: string, rows: Array<Record<string, string>>): RecordField {
  const values = rows.map((r) => (r[field] ?? '').trim()).filter((v) => v.length > 0);
  const type = inferType(values);
  const sample = values[0];

  return sample !== undefined ? { field, type, sample } : { field, type };
}

// Type inference from observed values only.
function inferType(values: string[]): string {
  if (values.length === 0) return 'unknown'; // empty in every row — unobservable
  if (values.every((v) => /^-?\d+(?:\.\d+)?$/.test(v))) return 'number';
  if (values.every((v) => /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(v) || /^\d{4}-\d{2}-\d{2}$/.test(v))) return 'date';
  return 'string';
}
