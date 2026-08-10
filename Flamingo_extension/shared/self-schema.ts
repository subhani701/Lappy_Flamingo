// Self-schema binding (CSV-free learning) — the default design-time binding.
//
// The fragile step in learning is CSV↔form column matching (the LLM guessing which
// record column a control holds). Self-schema removes that guess entirely: it
// derives one record field per supported control from the form's OWN fused
// accessible name, so binding is identity — a control can only ever bind to its own
// field. The recipe is then keyed to the form's real fields; a later, deliberate
// "bind to my DB columns" pass (the LLM) is the only place column-matching happens.
//
// Pure and unit-tested; imported by the extension orchestrator.

import type { IdentifiedControl } from './form-model.js';
import type { MappingResult } from './coverage.js';
import type { RecordField } from './recipe.js';

export function slugField(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'field';
}

export interface SelfSchema {
  schema: RecordField[];
  mapping: MappingResult;
}

// One field per supported control, keyed by a unique slug of its accessible name.
// Unsupported controls (file upload, unknown widgets) are recorded as unmatched —
// accounted for, never silently dropped (the coverage gate depends on this).
export function selfSchemaBinding(controls: IdentifiedControl[]): SelfSchema {
  const mapping: MappingResult = { mappings: [], unmatched: [] };
  const schema: RecordField[] = [];
  const used = new Set<string>();

  for (const c of controls) {
    if (!c.strategy.supported) {
      mapping.unmatched.push({ column: c.accessibleName || c.id, reason: `${c.widgetClass} not yet drivable`, detail: { code: 'unsupported-widget' } });
      continue;
    }
    let column = slugField(c.accessibleName || c.id);
    while (used.has(column)) column = `${column}-2`;
    used.add(column);
    mapping.mappings.push({ column, controlId: c.id });
    schema.push({ field: column, type: c.widgetClass === 'number' ? 'number' : 'string' });
  }
  return { schema, mapping };
}
