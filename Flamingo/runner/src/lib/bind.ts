// Real LLM binding for the design-time pipeline (RPA-Design.docx §4.1 step 3 / §9.3).
//
// The LLM lives on the BACKEND (key stays server-side). This bridges explore2's deterministic
// UFM to the backend `/map-model` binding call: it sends the classified controls + the record
// schema, and turns the returned column→control mapping into compiler Bindings. No name-match
// stand-in — the mapping is the model's. Pure `mappingToBindings` is unit-tested; the fetch is a
// thin transport.

import type { Binding } from '../../../shared/recipe/compiler.js';
import type { MappingResult } from '../../../shared/exploration/coverage.js';
import type { RecordField } from '../../../shared/recipe/recipe.js';

// The minimal control shape the backend map-model prompt reads (IdentifiedControl subset).
export interface BindControl {
  id: string;
  accessibleName: string;
  widgetClass: string;
  section?: string;
  options?: string[];
}

// Pure: the model's mapping → compiler Bindings. (unmatched columns are reported, not bound.)
export function mappingToBindings(mapping: MappingResult): Binding[] {
  return mapping.mappings.map((m) => ({ column: m.column, controlId: m.controlId }));
}

// Call the backend LLM binder. Throws on transport/LLM failure so the caller can fail loud
// (directive §21) rather than silently fall back. Returns the model's MappingResult.
export async function bindViaBackend(backendUrl: string, controls: BindControl[], recordSchema: RecordField[]): Promise<MappingResult> {
  const r = await fetch(`${backendUrl}/map-model`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ controls, recordSchema }),
  });
  if (!r.ok) throw new Error(`map-model → ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const body = (await r.json()) as { ok: boolean; mapping?: MappingResult; error?: string };
  if (!body.ok || !body.mapping) throw new Error(`map-model failed: ${body.error ?? 'no mapping returned'}`);
  return body.mapping;
}

// One AI-proposed test value per control (column = the control's accessibleName). Used only on the
// NO-CSV path so a form can still be filled/dry-run without a hand-authored record schema. Throws
// on failure so the caller falls back to structure-only capture (never silently invents data).
export interface SynthValue {
  controlId: string;
  column: string;
  value: string;
}
export async function synthViaBackend(backendUrl: string, controls: BindControl[]): Promise<SynthValue[]> {
  const r = await fetch(`${backendUrl}/synth-values`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ controls }),
  });
  if (!r.ok) throw new Error(`synth-values → ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const body = (await r.json()) as { ok: boolean; values?: SynthValue[]; error?: string };
  if (!body.ok || !body.values) throw new Error(`synth-values failed: ${body.error ?? 'no values returned'}`);
  return body.values;
}
