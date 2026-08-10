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
import type { RecordField } from '../../../shared/recipe/recipe.js';
import { deriveField } from './record-fields.js';
import { readXlsx } from './xlsx.js';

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

// Dispatches to readCsv or readXlsx by extension — the one entry point every
// caller should use once a path came from resolveCsv (which now resolves
// either a .csv or an .xlsx). Named to keep every existing `readCsv(...)`
// call site's meaning honest: it's reading a "csv-shaped" record source, not
// necessarily a literal .csv file.
export function readCsvOrXlsx(path: string): CsvData {
  return /\.xlsx$/i.test(path) ? readXlsx(path) : readCsv(path);
}
