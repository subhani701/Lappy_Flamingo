import { describe, it, expect } from 'vitest';
import { fileURLToPath } from 'node:url';
import { readCsv } from './csv.js';

const CSV = fileURLToPath(new URL('../../../portals/automation-voltusfreight-net/data/enquiry/Enquiry_Master.csv', import.meta.url));

describe('readCsv on the real records.csv', () => {
  const { schema, rows } = readCsv(CSV);

  it('reads all 12 rows', () => {
    expect(rows).toHaveLength(12);
  });

  it('derives a schema with all 47 columns', () => {
    expect(schema).toHaveLength(47);
  });

  it('the first row is the sea_imp_fcl scenario', () => {
    expect(rows[0]?.['Enquiry_ID']).toBe('sea_imp_fcl');
    expect(rows[0]?.['Mode_of_Shipment']).toBe('Sea');
    expect(rows[0]?.['Incoterms']).toBe('FCA - Free Carrier');
  });

  it('infers types from observed values only', () => {
    const byField = Object.fromEntries(schema.map((f) => [f.field, f]));
    expect(byField['Enquiry_ID']?.type).toBe('string');
    expect(byField['Cargo_Value']?.type).toBe('number');
    expect(byField['Ready_to_Load']?.type).toBe('date');
  });

  it('reports an all-empty column as "unknown" with no sample (unobservable)', () => {
    const imoClass = schema.find((f) => f.field === 'IMO_Class');
    expect(imoClass?.type).toBe('unknown');
    expect(imoClass?.sample).toBeUndefined();
  });

  it('carries a sample value for populated columns', () => {
    const mode = schema.find((f) => f.field === 'Mode_of_Shipment');
    expect(mode?.sample).toBe('Sea');
  });
});
