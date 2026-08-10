// Repeat-group expander — deterministic UI-op sequence from a flat line-item collection.
// Dataset mirrors the real Sea_FCL cargo CSV (ENQ0001: Option 1 rows 1,2; Option 2 row 1).
import { describe, it, expect } from 'vitest';
import { expandRepeatGroup, groupByOption, rowsForRecord, type RepeatGroupSpec, type RepeatRow } from './repeat.js';

const SPEC: RepeatGroupSpec = {
  collection: 'cargo',
  optionColumn: 'Option_no',
  rowColumn: 'Row_no',
  optionFields: ['FCL_Option_Name', 'FCL_Description'],
  rowFields: ['FCL_Container_Type', 'FCL_Container_Quantity', 'FCL_Weight_(mt)'],
};
const CARGO: RepeatRow[] = [
  { Enquiry_ID: 'ENQ0001', Option_no: '1', Row_no: '1', FCL_Option_Name: 'Opt1', FCL_Description: 'D1', FCL_Container_Type: '20ft', FCL_Container_Quantity: '1', 'FCL_Weight_(mt)': '2000' },
  { Enquiry_ID: 'ENQ0001', Option_no: '1', Row_no: '2', FCL_Option_Name: 'Opt1', FCL_Description: 'D1', FCL_Container_Type: '40ft', FCL_Container_Quantity: '2', 'FCL_Weight_(mt)': '3000' },
  { Enquiry_ID: 'ENQ0001', Option_no: '2', Row_no: '1', FCL_Option_Name: 'Opt2', FCL_Description: 'D2', FCL_Container_Type: '40ftHC', FCL_Container_Quantity: '3', 'FCL_Weight_(mt)': '3200' },
  { Enquiry_ID: 'ENQ0002', Option_no: '1', Row_no: '1', FCL_Option_Name: 'X', FCL_Description: 'Y', FCL_Container_Type: '20ft', FCL_Container_Quantity: '2', 'FCL_Weight_(mt)': '2500' },
];

describe('repeat-group — expand (Option/Row → UI ops)', () => {
  const enq1 = rowsForRecord(CARGO, 'Enquiry_ID', 'ENQ0001');
  const ops = expandRepeatGroup(SPEC, enq1);

  it('filters the collection to one parent record', () => {
    expect(enq1).toHaveLength(3);
    expect(rowsForRecord(CARGO, 'Enquiry_ID', 'ENQ0002')).toHaveLength(1);
  });

  it('first option + first row are pre-rendered (no add-* before them)', () => {
    expect(ops[0]).toEqual({ op: 'fill-option', optionIndex: 0, values: { FCL_Option_Name: 'Opt1', FCL_Description: 'D1' } });
    expect(ops[1]!.op).toBe('fill-row'); // straight to the first row, no add-row
  });

  it('a 2nd row emits add-row; a 2nd option emits add-option', () => {
    const kinds = ops.map((o) => o.op);
    expect(kinds).toEqual(['fill-option', 'fill-row', 'add-row', 'fill-row', 'add-option', 'fill-option', 'fill-row']);
  });

  it('option-level fields come from the option, row-level fields per row', () => {
    const row2 = ops.find((o) => o.op === 'fill-row' && o.optionIndex === 0 && o.rowIndex === 1) as Extract<import('./repeat.js').RepeatOp, { op: 'fill-row' }>;
    expect(row2.values).toEqual({ FCL_Container_Type: '40ft', FCL_Container_Quantity: '2', 'FCL_Weight_(mt)': '3000' });
    const opt2 = ops.find((o) => o.op === 'fill-option' && o.optionIndex === 1) as Extract<import('./repeat.js').RepeatOp, { op: 'fill-option' }>;
    expect(opt2.values.FCL_Option_Name).toBe('Opt2');
  });

  it('rows are ordered by Row_no even if the CSV is shuffled (deterministic)', () => {
    const shuffled = [enq1[1]!, enq1[2]!, enq1[0]!];
    const g = groupByOption(shuffled, 'Option_no', 'Row_no');
    expect(g.get('1')!.map((r) => r.Row_no)).toEqual(['1', '2']);
  });

  it('empty collection → no ops', () => {
    expect(expandRepeatGroup(SPEC, [])).toEqual([]);
  });

  it('is deterministic (same input → identical ops)', () => {
    expect(expandRepeatGroup(SPEC, enq1)).toEqual(ops);
  });
});
