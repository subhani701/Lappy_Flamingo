import { describe, it, expect } from 'vitest';
import { groupRepeatedColumns } from './repeat-record.js';

describe('groupRepeatedColumns', () => {
  it('leaves an ordinary flat row completely unchanged', () => {
    const row = { POL: 'Mumbai', POD: 'Dubai' };
    expect(groupRepeatedColumns(row)).toEqual({ POL: 'Mumbai', POD: 'Dubai' });
  });

  it('groups LineItemN_Field headers into a nested array, one object per row', () => {
    const row = {
      Consignee: 'Acme Corp',
      LineItem1_Qty: '10',
      LineItem1_Desc: 'Steel pipes',
      LineItem2_Qty: '5',
      LineItem2_Desc: 'Copper wire',
    };
    expect(groupRepeatedColumns(row)).toEqual({
      Consignee: 'Acme Corp',
      LineItem: [
        { Qty: '10', Desc: 'Steel pipes' },
        { Qty: '5', Desc: 'Copper wire' },
      ],
    });
  });

  it('orders rows by the numeric infix, not by column order in the source row', () => {
    const row = { LineItem2_Qty: '5', LineItem1_Qty: '10' };
    expect(groupRepeatedColumns(row)).toEqual({ LineItem: [{ Qty: '10' }, { Qty: '5' }] });
  });

  it('supports more than one independent repeat group in the same row', () => {
    const row = {
      LineItem1_Qty: '10',
      LineItem2_Qty: '5',
      Contact1_Name: 'Alice',
      Contact2_Name: 'Bob',
    };
    expect(groupRepeatedColumns(row)).toEqual({
      LineItem: [{ Qty: '10' }, { Qty: '5' }],
      Contact: [{ Name: 'Alice' }, { Name: 'Bob' }],
    });
  });

  it('does not mistake a plain trailing-digit column name for a repeated group', () => {
    // No underscore-delimited field suffix — not a match for the convention.
    const row = { Phone2: '9876543210' };
    expect(groupRepeatedColumns(row)).toEqual({ Phone2: '9876543210' });
  });
});
