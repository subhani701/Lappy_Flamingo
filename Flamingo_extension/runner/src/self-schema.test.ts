// Self-schema (CSV-free) binding — the default design-time binding path. Proves it
// derives fields from the form itself, binds identity (no CSV↔form guess), dedupes
// colliding names, and accounts for unsupported controls without dropping them.

import { describe, it, expect } from 'vitest';
import { selfSchemaBinding, slugField } from '../../shared/self-schema.js';
import { classifyAll, assignIds, type RawControl } from '../../shared/form-model.js';

function controls(raw: RawControl[]): ReturnType<typeof assignIds> {
  return assignIds(classifyAll(raw));
}

describe('slugField', () => {
  it('lower-kebab-cases and trims', () => {
    expect(slugField('Master Air Waybill')).toBe('master-air-waybill');
    expect(slugField('  Origin / POL *  ')).toBe('origin-pol');
    expect(slugField('')).toBe('field');
  });
});

describe('selfSchemaBinding', () => {
  it('binds every supported control to its own field (identity — no CSV)', () => {
    const cs = controls([
      { tag: 'input', type: 'text', accessibleName: 'Master Air Waybill', locator: 'getByLabel:Master Air Waybill' },
      { tag: 'textarea', accessibleName: 'Remarks', locator: 'getByLabel:Remarks' },
    ]);
    const { schema, mapping } = selfSchemaBinding(cs);

    expect(mapping.mappings).toHaveLength(2);
    expect(mapping.unmatched).toHaveLength(0);
    // identity: each mapping's control is the one whose name produced the column.
    for (const m of mapping.mappings) {
      const c = cs.find((x) => x.id === m.controlId)!;
      expect(m.column).toBe(slugField(c.accessibleName));
    }
    expect(schema.map((f) => f.field)).toEqual(['master-air-waybill', 'remarks']);
  });

  it('dedupes colliding field names so the schema stays clean', () => {
    const cs = controls([
      { tag: 'input', type: 'text', accessibleName: 'Type', locator: 'getByLabel:Type' },
      { tag: 'input', type: 'text', accessibleName: 'Type', locator: 'css:#type2' },
    ]);
    const { schema } = selfSchemaBinding(cs);
    expect(schema.map((f) => f.field)).toEqual(['type', 'type-2']);
  });

  it('records unsupported controls as unmatched — never silently dropped', () => {
    const cs = controls([
      { tag: 'input', type: 'text', accessibleName: 'Shipper', locator: 'getByLabel:Shipper' },
      { tag: 'input', type: 'file', accessibleName: 'Attach Document', locator: 'getByLabel:Attach Document' },
    ]);
    const { schema, mapping } = selfSchemaBinding(cs);
    expect(mapping.mappings.map((m) => m.column)).toEqual(['shipper']);
    expect(mapping.unmatched).toHaveLength(1);
    expect(mapping.unmatched[0]!.column).toBe('Attach Document');
    expect(schema).toHaveLength(1);
  });

  it('types number widgets as number, others as string', () => {
    const cs = controls([
      { tag: 'input', type: 'number', accessibleName: 'Gross Weight', locator: 'getByLabel:Gross Weight' },
      { tag: 'input', type: 'text', accessibleName: 'Consignee', locator: 'getByLabel:Consignee' },
    ]);
    const { schema } = selfSchemaBinding(cs);
    expect(schema.find((f) => f.field === 'gross-weight')!.type).toBe('number');
    expect(schema.find((f) => f.field === 'consignee')!.type).toBe('string');
  });
});
