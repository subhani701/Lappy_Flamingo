// Repeat groups (SUCCESS.md §1.4 / PLAN Phase 1.4) — the deterministic core.
//
// A repeat group is a form section built from a COLLECTION of line-item records grouped into UI
// "Options", each holding one or more "Rows" (e.g. the Enquiry cargo tables: an Option has a
// name/description filled ONCE, then N container Rows). The line-item CSV is flat with an
// `Option_no` and `Row_no` column; the FIRST option and the FIRST row of each option are already
// on screen, so "New Option" is clicked from the 2nd option and "Add Row" from the 2nd row.
//
// This module turns a flat collection into the exact ORDERED sequence of UI operations. Pure and
// deterministic (no DOM, no clock) — the runtime executes the ops; the compiler/capture wire the
// locators. Grounded in the real cargo CSVs (Sea_FCL: Enquiry_ID, Option_no, Row_no, …).

export interface RepeatGroupSpec {
  collection: string; // the record's line-item collection, e.g. 'cargo'
  optionColumn: string; // groups rows into UI Options (e.g. 'Option_no')
  rowColumn: string; // orders rows within an Option (e.g. 'Row_no')
  optionFields: string[]; // columns filled ONCE per Option (constant within the option)
  rowFields: string[]; // columns filled per Row
}

export type RepeatRow = Record<string, string>;

// One UI operation. The runtime maps add-option/add-row → a click on the group's trigger, and
// fill-* → driving each field. optionIndex/rowIndex are 0-based positions (not the CSV numbers),
// so the runtime targets the Nth rendered block regardless of the source numbering.
export type RepeatOp =
  | { op: 'add-option'; optionIndex: number }
  | { op: 'fill-option'; optionIndex: number; values: RepeatRow }
  | { op: 'add-row'; optionIndex: number; rowIndex: number }
  | { op: 'fill-row'; optionIndex: number; rowIndex: number; values: RepeatRow };

const num = (v: string | undefined): number => {
  const n = Number((v ?? '').trim());
  return Number.isFinite(n) ? n : Number.POSITIVE_INFINITY; // non-numeric sorts last, stably
};
const pick = (row: RepeatRow, cols: string[]): RepeatRow => Object.fromEntries(cols.map((c) => [c, (row[c] ?? '').trim()]));

// Group rows into Options in FIRST-SEEN order; rows within an option ordered by the row column
// (numeric, stable). Deterministic given the input order.
export function groupByOption(rows: RepeatRow[], optionColumn: string, rowColumn: string): Map<string, RepeatRow[]> {
  const groups = new Map<string, RepeatRow[]>();
  for (const r of rows) {
    const key = (r[optionColumn] ?? '1').trim() || '1';
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(r);
  }
  for (const [, rs] of groups) rs.sort((a, b) => num(a[rowColumn]) - num(b[rowColumn]));
  return groups;
}

// Expand a collection into the ordered op sequence. First option/row are pre-rendered (no add);
// options after the first emit add-option; rows after the first in an option emit add-row.
// Option-level fields are taken from the FIRST row of the option and filled once.
export function expandRepeatGroup(spec: RepeatGroupSpec, rows: RepeatRow[]): RepeatOp[] {
  const ops: RepeatOp[] = [];
  if (rows.length === 0) return ops;
  const options = [...groupByOption(rows, spec.optionColumn, spec.rowColumn).values()];
  options.forEach((optionRows, oi) => {
    if (oi > 0) ops.push({ op: 'add-option', optionIndex: oi });
    if (spec.optionFields.length > 0) ops.push({ op: 'fill-option', optionIndex: oi, values: pick(optionRows[0]!, spec.optionFields) });
    optionRows.forEach((row, ri) => {
      if (ri > 0) ops.push({ op: 'add-row', optionIndex: oi, rowIndex: ri });
      if (spec.rowFields.length > 0) ops.push({ op: 'fill-row', optionIndex: oi, rowIndex: ri, values: pick(row, spec.rowFields) });
    });
  });
  return ops;
}

// Convenience: filter a flat line-item collection to one parent record (by its key column),
// e.g. all cargo rows for Enquiry_ID = 'ENQ0001'. The parent id links master ↔ line items.
export function rowsForRecord(rows: RepeatRow[], keyColumn: string, keyValue: string): RepeatRow[] {
  return rows.filter((r) => (r[keyColumn] ?? '').trim() === keyValue.trim());
}
