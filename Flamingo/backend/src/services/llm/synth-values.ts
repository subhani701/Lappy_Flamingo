// synth-values — AI value synthesis for the NO-CSV design-time path.
//
// When a form is learned without a record schema (no CSV), there is nothing to fill it with. This
// asks the model to propose ONE realistic sample value per captured control, so the form can still
// be dry-run (filled, never submitted) and a recipe produced. It is the mirror of map-model: there
// the LLM binds columns→controls; here it invents the column values themselves. Purely for
// test-fill — the human replaces these with real data before any live run.
//
// Generic (no portal knowledge): it reasons only from each control's accessibleName, widget class,
// section, and — critically — its enumerated options. For an option-bearing control the value is
// snapped to one of the real options so a strict <select> can never receive an invalid value.

import { askModel } from './model.js';
import { resolveControlId } from './map-model.js';
import { httpError } from '../../lib/http.js';

export interface SynthControl {
  id: string;
  accessibleName: string;
  widgetClass: string;
  section?: string;
  options?: string[];
}
// column = the control's accessibleName, so the synthetic record is human-readable and the
// downstream binding is a trivial identity (column ↔ its own control).
export interface SynthValue {
  controlId: string;
  column: string;
  value: string;
}

function buildPrompt(controls: SynthControl[]): string {
  const lines = controls
    .map((c) => {
      const opts = c.options?.length ? ` · options: [${c.options.slice(0, 20).join(', ')}]` : '';
      const sec = c.section ? ` · section: ${c.section}` : '';
      return `  [${c.id}] "${c.accessibleName}" — ${c.widgetClass}${sec}${opts}`;
    })
    .join('\n');

  return `You generate ONE realistic sample value for EACH field of a form, so the form can be
TEST-FILLED (it is NEVER submitted). Produce plausible, internally-consistent data a real user
might enter.

## Form controls (reference each by its [id]):
${lines}

## Output ONLY this JSON object:
{
  "values": [ { "controlId": "<one [id] above>", "value": "<a realistic value>" } ]
}

## Rules (strict):
- Produce a value for EVERY control listed above, referenced by its exact [id].
- If a control lists "options: [...]", the value MUST be EXACTLY one of those options (verbatim).
- Dates use dd/mm/yyyy. Emails look like real emails. Numbers are plain numbers (no units).
- For a checkbox/toggle, use "true" or "false".
- Keep values internally consistent (e.g. a city matches its country) where the fields relate.
- Output ONLY the JSON object — no prose, no code fences.`;
}

// Snap a model-proposed value onto a control's real options so a strict select can't get an
// invalid value: exact, then case/space-insensitive, then substring; else fall back to the first
// option. Controls with no options keep the model's value verbatim.
export function snapToOption(value: string, options: string[] | undefined): string {
  if (!options?.length) return value;
  const v = value.trim();
  const exact = options.find((o) => o === v);
  if (exact) return exact;
  const ci = options.find((o) => o.trim().toLowerCase() === v.toLowerCase());
  if (ci) return ci;
  const sub = options.find((o) => o.toLowerCase().includes(v.toLowerCase()) || v.toLowerCase().includes(o.toLowerCase()));
  return sub ?? options[0]!;
}

export async function synthValues(controls: SynthControl[]): Promise<SynthValue[]> {
  const raw = await askModel(buildPrompt(controls), { json: true });

  let parsed: { values?: unknown };
  try {
    parsed = JSON.parse(stripFences(raw)) as typeof parsed;
  } catch {
    throw httpError(502, `Model did not return valid JSON. Raw:\n${raw.slice(0, 800)}`);
  }

  const byId = new Map(controls.map((c) => [c.id, c] as const));
  const validIds = new Set(controls.map((c) => c.id));
  const byName = new Map(controls.map((c) => [c.accessibleName, c.id] as const));
  const seen = new Set<string>();
  const out: SynthValue[] = [];

  for (const v of Array.isArray(parsed.values) ? (parsed.values as Array<Record<string, unknown>>) : []) {
    const resolved = resolveControlId(String(v['controlId'] ?? ''), validIds, byName);
    if (!resolved || seen.has(resolved)) continue;
    const control = byId.get(resolved)!;
    const value = snapToOption(String(v['value'] ?? ''), control.options);
    out.push({ controlId: resolved, column: control.accessibleName, value });
    seen.add(resolved);
  }
  // Any control the model skipped still gets a value (options → first option; else empty) so the
  // synthetic record covers the whole form — never silently short.
  for (const c of controls) {
    if (seen.has(c.id)) continue;
    out.push({ controlId: c.id, column: c.accessibleName, value: c.options?.length ? c.options[0]! : '' });
  }
  return out;
}

function stripFences(text: string): string {
  return text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
}
