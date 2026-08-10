// Record-schema field inference — shared by every record-source reader
// (csv.ts, xlsx.ts, ...). Types are inferred from the observed values, never
// guessed. A column that is empty in every row is honestly reported as
// "unknown" — its type is unobservable, exactly as the source analysis flags.

import type { RecordField } from '../../../shared/recipe/recipe.js';

export function deriveField(field: string, rows: Array<Record<string, string>>): RecordField {
  const values = rows.map((r) => (r[field] ?? '').trim()).filter((v) => v.length > 0);
  const type = inferType(values);
  const sample = values[0];

  return sample !== undefined ? { field, type, sample } : { field, type };
}

function inferType(values: string[]): string {
  if (values.length === 0) return 'unknown'; // empty in every row — unobservable
  if (values.every((v) => /^-?\d+(?:\.\d+)?$/.test(v))) return 'number';
  if (values.every((v) => /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(v) || /^\d{4}-\d{2}-\d{2}$/.test(v))) return 'date';
  return 'string';
}
