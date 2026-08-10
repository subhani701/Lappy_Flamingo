// Record-schema adapter (§4.1) — serves the extension the "DB record schema" the
// design-time learner needs to bind columns to controls, plus one sample record
// to drive the dry-run fill. Today the adapter is a CSV in the portal's data/ dir
// (the RUNBOOK's record-schema adapter); the shape returned here is source-neutral,
// so swapping in a real record source later is a change to this file alone.

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'csv-parse/sync';
import { config } from '../lib/config.js';
import { httpError } from '../lib/http.js';
import type { RecordField } from '../../../shared/recipe.js';

const VALID_ID = /^[a-z0-9-]+$/;

export interface RecordSchemaResult {
  csv: string; // which adapter file supplied the schema
  schema: RecordField[]; // field list (name + inferred type + sample) for the LLM binding
  sampleRecord: Record<string, string>; // first row — drives the dry-run fill
}

// Type inference from observed values only — a column empty in every row is
// honestly "unknown" (its type is unobservable), mirroring runner/src/csv.ts.
function inferType(values: string[]): string {
  if (values.length === 0) return 'unknown';
  if (values.every((v) => /^-?\d+(?:\.\d+)?$/.test(v))) return 'number';
  if (values.every((v) => /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(v) || /^\d{4}-\d{2}-\d{2}$/.test(v))) return 'date';
  return 'string';
}

function deriveField(field: string, rows: Array<Record<string, string>>): RecordField {
  const values = rows.map((r) => (r[field] ?? '').trim()).filter((v) => v.length > 0);
  const type = inferType(values);
  const sample = values[0];
  return sample !== undefined ? { field, type, sample } : { field, type };
}

// Read a portal's record schema. `csvName` optionally pins a specific adapter file;
// otherwise the first CSV in the data dir (sorted) is used.
export function readRecordSchema(portalId: string, formId: string, csvName?: string): RecordSchemaResult {
  if (!VALID_ID.test(portalId) || !VALID_ID.test(formId)) {
    throw httpError(400, 'Invalid portalId or formId');
  }
  const dataDir = path.join(config.portalsDir, portalId, 'data');

  let files: string[];
  try {
    files = readdirSync(dataDir).filter((f) => f.toLowerCase().endsWith('.csv'));
  } catch {
    throw httpError(404, `No data dir for portal "${portalId}" — drop a record-schema CSV in portals/${portalId}/data/`);
  }
  if (files.length === 0) throw httpError(404, `No CSV in portals/${portalId}/data/ — a record schema is required to bind fields`);

  let chosen: string;
  if (csvName) {
    // Basename only — never let a caller escape the data dir.
    const base = path.basename(csvName);
    if (!files.includes(base)) throw httpError(404, `CSV "${base}" not found in portals/${portalId}/data/`);
    chosen = base;
  } else {
    chosen = files.sort()[0]!;
  }

  let rows: Array<Record<string, string>>;
  try {
    rows = parse(readFileSync(path.join(dataDir, chosen), 'utf8'), {
      columns: true,
      skip_empty_lines: true,
      trim: true,
      bom: true,
    }) as Array<Record<string, string>>;
  } catch (error) {
    throw httpError(422, `Could not parse ${chosen}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const first = rows[0];
  if (!first) throw httpError(422, `${chosen} has no data rows`);

  const schema = Object.keys(first).map((field) => deriveField(field, rows));
  return { csv: chosen, schema, sampleRecord: first };
}

// List the CSV adapters available for a portal (so the operator can pick one).
export function listRecordSchemas(portalId: string): string[] {
  if (!VALID_ID.test(portalId)) return [];
  try {
    return readdirSync(path.join(config.portalsDir, portalId, 'data'))
      .filter((f) => f.toLowerCase().endsWith('.csv'))
      .sort();
  } catch {
    return [];
  }
}
