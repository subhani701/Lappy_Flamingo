// map-model — Learner v2 mapping (P1c). The LLM's job is narrowed to pure
// semantic BINDING: given the deterministic structured form model (controls with
// stable ids + widget classes) and the record schema, decide which record column
// fills which control. It does NOT choose interaction strategy (the classifier
// already did) and it may NOT silently drop a column: every column is returned in
// exactly one of `mappings` or `unmatched` (with a reason). Assembly + coverage
// happen deterministically in the caller (shared/coverage.ts).

import { askModel } from './model.js';
import { httpError } from '../lib/http.js';
import type { RecordField } from '../../../shared/recipe.js';
import type { IdentifiedControl } from '../../../shared/form-model.js';
import type { MappingResult } from '../../../shared/coverage.js';

function buildPrompt(controls: IdentifiedControl[], recordSchema: RecordField[], hint?: string): string {
  const hintBlock = hint && hint.trim() ? `\n## Operator guidance (follow this — it resolves ambiguous mappings):\n${hint.trim()}\n` : '';
  const controlLines = controls
    .map((c) => {
      const opts = c.options?.length ? ` · options: [${c.options.slice(0, 12).join(', ')}]` : '';
      const sec = c.section ? ` · section: ${c.section}` : '';
      return `  [${c.id}] "${c.accessibleName}" — ${c.widgetClass}${sec}${opts}`;
    })
    .join('\n');

  const columnLines = recordSchema
    .map((f) => `  - ${f.field} (${f.type})${f.sample ? ` e.g. "${f.sample}"` : ''}`)
    .join('\n');

  return `You BIND record columns to form controls. You are given a deterministic,
already-classified model of a form (each control has a stable id and a widget
class) and the record's columns. Decide, by MEANING, which column each control
holds. You do NOT choose how to type/click anything — that is already decided.
${hintBlock}
## Form controls (evidence — reference them by [id]):
${controlLines}

## Record columns:
${columnLines}

## Output ONLY this JSON object:
{
  "mappings":  [ { "column": "<exact column>", "controlId": "<one [id] above>" } ],
  "unmatched": [ { "column": "<exact column>", "reason": "<why no control fits>" } ]
}

## Rules (strict):
- EVERY record column MUST appear EXACTLY ONCE, in either "mappings" or "unmatched".
- "controlId" MUST be one of the ids listed above — never invent one.
- Map by meaning, not by exact string (e.g. "Load Type" control ↔ "Transportation_By"
  column; "Origin City" ↔ "From_Address"; "Dropdown" in the Country section ↔
  "Country_of_Origin").
- Map at most ONE column to a given control; pick the best-fitting column.
- If no control in the model fits a column, put it in "unmatched" with a specific
  reason (e.g. "no control for this field in the captured state — likely
  conditional / not yet revealed"). NEVER omit a column.
- Output ONLY the JSON object, no prose, no code fences.`;
}

export async function mapModel(
  controls: IdentifiedControl[],
  recordSchema: RecordField[],
  hint?: string,
): Promise<MappingResult> {
  const raw = await askModel(buildPrompt(controls, recordSchema, hint), { json: true, label: 'map-model (bind)' });

  let parsed: { mappings?: unknown; unmatched?: unknown };
  try {
    parsed = JSON.parse(stripFences(raw)) as typeof parsed;
  } catch {
    throw httpError(502, `Model did not return valid JSON. Raw:\n${raw.slice(0, 800)}`);
  }

  const validIds = new Set(controls.map((c) => c.id));
  const columns = new Set(recordSchema.map((f) => f.field));
  const seen = new Set<string>();

  const mappings: MappingResult['mappings'] = [];
  const unmatched: MappingResult['unmatched'] = [];

  for (const m of Array.isArray(parsed.mappings) ? (parsed.mappings as Array<Record<string, unknown>>) : []) {
    const column = String(m['column'] ?? '');
    const controlId = String(m['controlId'] ?? '');
    if (!columns.has(column) || seen.has(column)) continue;
    if (!validIds.has(controlId)) {
      unmatched.push({ column, reason: `model referenced unknown control "${controlId}"` });
    } else {
      mappings.push({ column, controlId });
    }
    seen.add(column);
  }
  for (const u of Array.isArray(parsed.unmatched) ? (parsed.unmatched as Array<Record<string, unknown>>) : []) {
    const column = String(u['column'] ?? '');
    if (!columns.has(column) || seen.has(column)) continue;
    unmatched.push({ column, reason: String(u['reason'] ?? 'no reason given') });
    seen.add(column);
  }
  // Defensive: any column the model forgot is recorded as unmatched — never dropped.
  for (const col of columns) {
    if (!seen.has(col)) unmatched.push({ column: col, reason: 'model omitted this column (auto-recorded so nothing is silently dropped)' });
  }

  return { mappings, unmatched };
}

function stripFences(text: string): string {
  return text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
}
