import { describe, it, expect } from 'vitest';
import { mappingToBindings } from './bind.js';
import type { MappingResult } from '../../../shared/exploration/coverage.js';

describe('bind — mapping → compiler bindings', () => {
  it('converts the model mapping into {column, controlId} bindings, dropping unmatched', () => {
    const mapping: MappingResult = {
      mappings: [
        { column: 'Country_of_Origin', controlId: 'c1' },
        { column: 'POL', controlId: 'c2' },
      ],
      unmatched: [{ column: 'Ready_to_Load', reason: 'no control captured' }],
    };
    expect(mappingToBindings(mapping)).toEqual([
      { column: 'Country_of_Origin', controlId: 'c1' },
      { column: 'POL', controlId: 'c2' },
    ]);
  });
  it('empty mapping → no bindings', () => {
    expect(mappingToBindings({ mappings: [], unmatched: [] })).toEqual([]);
  });
});
