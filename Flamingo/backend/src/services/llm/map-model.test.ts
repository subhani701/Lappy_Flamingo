// resolveControlId — the LLM-output normalizer that fixed the "0 bound / N unmatched" bug where
// the model echoed control ids wrapped in the prompt's display brackets (`[getByLabel:Foo]`).
import { describe, it, expect } from 'vitest';
import { resolveControlId } from './map-model.js';

const validIds = new Set(['getByLabel:Mode of Shipment', 'getByLabel:POL']);
const byName = new Map([['Mode of Shipment', 'getByLabel:Mode of Shipment']]);

describe('resolveControlId', () => {
  it('accepts a plain valid id', () => {
    expect(resolveControlId('getByLabel:POL', validIds, byName)).toBe('getByLabel:POL');
  });
  it('strips the display brackets the prompt uses (the real bug)', () => {
    expect(resolveControlId('[getByLabel:Mode of Shipment]', validIds, byName)).toBe('getByLabel:Mode of Shipment');
  });
  it('trims surrounding whitespace', () => {
    expect(resolveControlId('  getByLabel:POL  ', validIds, byName)).toBe('getByLabel:POL');
  });
  it('falls back to accessibleName when the model returns the label instead of the id', () => {
    expect(resolveControlId('Mode of Shipment', validIds, byName)).toBe('getByLabel:Mode of Shipment');
  });
  it('returns null for a genuinely unknown control (still fails loud)', () => {
    expect(resolveControlId('[getByLabel:Nonexistent]', validIds, byName)).toBeNull();
  });
});
