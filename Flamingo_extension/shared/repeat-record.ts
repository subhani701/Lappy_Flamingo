// The CSV convention for a RepeatGroup's array-bound field (see recipe.ts's
// RepeatRecordValue): a flat CSV has no native way to express "one field,
// repeated per row" — this codebase's real proposal data already uses
// repeated-column-group headers to work around that (`LineItem1_Qty`,
// `LineItem1_Desc`, `LineItem2_Qty`, ...). Rather than inventing a new format,
// this detects that EXISTING convention and folds it into the nested
// `Array<Record<string, unknown>>` shape RepeatGroup.bindsToArray expects,
// before the record reaches anything downstream — every consumer (fillForm,
// fillRepeatGroup, the backend's /records endpoint) relies on the ONE nested
// contract regardless of source format.
//
// Shared so both the backend's CSV→record adapter (record-schema.ts) and the
// runner's dry-run CSV reader (csv.ts) apply the identical grouping — a
// second implementation could silently drift on the regex or the sort order.
const REPEATED_COLUMN = /^(.+?)(\d+)_(.+)$/;

export function groupRepeatedColumns(row: Record<string, string>): Record<string, unknown> {
  const flat: Record<string, unknown> = {};
  // basename -> (1-based row number -> {field: value})
  const groups = new Map<string, Map<number, Record<string, string>>>();

  for (const [key, value] of Object.entries(row)) {
    const m = REPEATED_COLUMN.exec(key);
    if (!m) {
      flat[key] = value;
      continue;
    }
    const basename = m[1]!;
    const n = Number(m[2]);
    const field = m[3]!;
    let byIndex = groups.get(basename);
    if (!byIndex) {
      byIndex = new Map();
      groups.set(basename, byIndex);
    }
    let obj = byIndex.get(n);
    if (!obj) {
      obj = {};
      byIndex.set(n, obj);
    }
    obj[field] = value;
  }

  // Numeric infix order (1, 2, 3...), not insertion/column order — a CSV
  // author can list LineItem2_* before LineItem1_* and still get row 1 first.
  for (const [basename, byIndex] of groups) {
    const indices = Array.from(byIndex.keys()).sort((a, b) => a - b);
    flat[basename] = indices.map((i) => byIndex.get(i)!);
  }

  return flat;
}
