// Detects which row of a raw spreadsheet grid is the REAL column-header row.
// Pure, zero dependencies (no xlsx library, no fs) — shared by every package
// that reads .xlsx record sources (runner's design-time learner, the
// backend's run-time record loader) so the one tricky piece of logic here
// has exactly one implementation and one set of tests.
//
// Real-world exports rarely start their real column headers on row 1. A Zoho
// Books Chart-of-Accounts export, for instance, has a title row ("CHART OF
// ACCOUNTS"), then a sparse grouping row ("Natural Account", "Sub group", …),
// and only THEN the real header row ("Account Code", "Account Name", …).
// Assuming row 1 is always the header would silently produce garbage column
// names for exactly this common shape.

function nonEmptyCount(row: string[]): number {
  return row.filter((cell) => cell.trim() !== '').length;
}

// A real data row almost always contains at least one bare-number cell (a
// code, an id, an amount, a level/count) — a header row of text labels never
// does. So rather than guess the table's width statistically (fragile on a
// small sheet, where a title/grouping row's width can tie or beat a genuine
// but sparse data row), the header row is simply the WIDEST row, among the
// ones with no numeric-looking cell at all. A title row and a sparse grouping
// row are both label-only but narrower than the real header; every data row
// is disqualified outright by its own numeric cells. Ties resolve to the
// EARLIER row (strict `>`) — a data row that happens to have no PURELY
// numeric cell (e.g. a phone number like "555-0100", which fails the bare
// -digit pattern) can tie the real header's width, and it always comes after
// it, so preferring later would pick the wrong one.
export function detectHeaderRow(grid: string[][], scanLimit = 20): number {
  const sample = grid.slice(0, scanLimit);
  let bestIndex = 0;
  let bestWidth = -1;
  for (let i = 0; i < sample.length; i++) {
    const row = sample[i]!;
    const width = nonEmptyCount(row);
    if (width === 0) continue;
    const looksLikeLabels = row.every((cell) => cell.trim() === '' || !/^-?\d+(\.\d+)?$/.test(cell.trim()));
    if (!looksLikeLabels) continue;
    if (width > bestWidth) {
      bestWidth = width;
      bestIndex = i;
    }
  }
  return bestIndex;
}
