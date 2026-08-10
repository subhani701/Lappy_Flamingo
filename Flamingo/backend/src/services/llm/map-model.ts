// map-model — Learner v2 mapping (P1c). The LLM's job is narrowed to pure
// semantic BINDING: given the deterministic structured form model (controls with
// stable ids + widget classes) and the record schema, decide which record column
// fills which control. It does NOT choose interaction strategy (the classifier
// already did) and it may NOT silently drop a column: every column is returned in
// exactly one of `mappings` or `unmatched` (with a reason). Assembly + coverage
// happen deterministically in the caller (shared/coverage.ts).

import { askModel } from './model.js';
import { httpError } from '../../lib/http.js';
import type { RecordField } from '../../../../shared/recipe/recipe.js';
import type { IdentifiedControl } from '../../../../shared/model/form-model.js';
import type { MappingResult } from '../../../../shared/exploration/coverage.js';

function buildPrompt(controls: IdentifiedControl[], recordSchema: RecordField[]): string {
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

// Resolve a controlId the model returned to a real control id (pure; unit-tested). Handles the
// two common LLM output quirks generically: the id echoed with the prompt's display brackets
// (`[id]`) or surrounding whitespace, and the accessibleName returned instead of the id.
export function resolveControlId(raw: string, validIds: Set<string>, byName: Map<string, string>): string | null {
  let s = raw.trim();
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1).trim();
  if (validIds.has(s)) return s;
  if (byName.has(s)) return byName.get(s)!;
  return null;
}

export async function mapModel(
  controls: IdentifiedControl[],
  recordSchema: RecordField[],
): Promise<MappingResult> {
  const raw = await askModel(buildPrompt(controls, recordSchema), { json: true });

  let parsed: { mappings?: unknown; unmatched?: unknown };
  try {
    parsed = JSON.parse(stripFences(raw)) as typeof parsed;
  } catch {
    throw httpError(502, `Model did not return valid JSON. Raw:\n${raw.slice(0, 800)}`);
  }

  const validIds = new Set(controls.map((c) => c.id));
  const columns = new Set(recordSchema.map((f) => f.field));
  const seen = new Set<string>();

  // Normalize a controlId the model returned. The prompt lists controls as `[<id>] "<name>"`, so
  // models frequently echo the id WRAPPED in the display brackets (`[getByLabel:Foo]`) or with
  // surrounding whitespace. Strip a single pair of enclosing brackets + trim, then (as a fallback)
  // resolve by exact id, else by accessibleName if the model returned the label instead. This is
  // generic output-hygiene — no portal-specific logic.
  const byName = new Map(controls.map((c) => [c.accessibleName, c.id] as const));
  const resolveId = (raw: string): string | null => resolveControlId(raw, validIds, byName);

  const mappings: MappingResult['mappings'] = [];
  const unmatched: MappingResult['unmatched'] = [];

  for (const m of Array.isArray(parsed.mappings) ? (parsed.mappings as Array<Record<string, unknown>>) : []) {
    const column = String(m['column'] ?? '');
    const controlId = String(m['controlId'] ?? '');
    if (!columns.has(column) || seen.has(column)) continue;
    const resolved = resolveId(controlId);
    if (!resolved) {
      unmatched.push({ column, reason: `model referenced unknown control "${controlId}"` });
    } else {
      mappings.push({ column, controlId: resolved });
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
