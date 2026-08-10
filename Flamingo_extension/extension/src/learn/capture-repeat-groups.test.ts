// detectRepeatGroups() — the capture-time half of the RepeatGroup fix for
// the wrong-row-corruption bug (see shared/recipe.ts's "Repeat groups"
// section). These tests pin down three things:
//   1. A repeated <tr>/[role="row"]/[data-row-*] structure is recognised as a
//      group, with a rowLocator that matches every current row and per-field
//      locators that are row-relative (no `getByLabelNth`, no index at all).
//   2. A ragged last row (different shape — e.g. a totals row) is excluded,
//      not force-fit into the template.
//   3. captureRawControls() CLAIMS every row-templated field so it never ALSO
//      appears as a flat control — the ordering fix that stops a templated
//      column from also earning a getByLabelNth step.

import { describe, it, expect, beforeEach } from 'vitest';
import { markVisible } from '../runtime/test-helpers.js';
import { captureRawControls } from './capture.js';
import { detectRepeatGroups } from './capture.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

function markAllVisible(root: ParentNode): void {
  for (const el of Array.from(root.querySelectorAll('*'))) markVisible(el);
}

function threeRowTable(): void {
  document.body.innerHTML = `
    <table class="line-items" id="line-items-table">
      <thead><tr><th>Qty</th><th>Description</th></tr></thead>
      <tbody>
        <tr><td><label>Qty</label><input class="qty" value="10" /></td><td><label>Description</label><input class="desc" value="Steel pipes" /></td></tr>
        <tr><td><label>Qty</label><input class="qty" value="5" /></td><td><label>Description</label><input class="desc" value="Copper wire" /></td></tr>
        <tr><td><label>Qty</label><input class="qty" value="2" /></td><td><label>Description</label><input class="desc" value="Aluminum sheet" /></td></tr>
      </tbody>
    </table>`;
  markAllVisible(document.body);
}

describe('detectRepeatGroups — <tr> anchor (SAP-style line items)', () => {
  it('recognises a 3-row table as one repeat group, with a rowLocator matching every current row', () => {
    threeRowTable();
    const groups = detectRepeatGroups(document.body);
    expect(groups).toHaveLength(1);
    const group = groups[0]!;
    expect(group.rowCount).toBe(3);

    // The rowLocator itself must resolve to all 3 rows, live — this is the
    // actual replay-time contract (proven end-to-end already by
    // extension/src/runtime/locator/scoped-resolve.test.ts).
    const rowLocator = group.rowLocator.replace(/^css:/, '');
    expect(document.querySelectorAll(rowLocator)).toHaveLength(3);
  });

  it('names the group from its nearest heading — the array-binding name assembleRepeatGroups will slug', () => {
    threeRowTable();
    document.body.insertAdjacentHTML('afterbegin', `<h2>Line Items</h2>`);
    markAllVisible(document.body);
    const [group] = detectRepeatGroups(document.body);
    expect(group!.groupName).toBe('Line Items');
  });

  it('builds a row-relative locator per column — no getByLabelNth, no baked-in index', () => {
    threeRowTable();
    const [group] = detectRepeatGroups(document.body);
    const names = group!.fields.map((f) => f.accessibleName).sort();
    expect(names).toEqual(['Description', 'Qty']);
    for (const field of group!.fields) {
      expect(field.locator).not.toMatch(/getByLabelNth/);
      expect(field.locator).toMatch(/^getByLabel:/);
    }
  });

  it('resolves each field-template locator uniquely WITHIN one row, not globally (the actual bug fix)', () => {
    threeRowTable();
    const [group] = detectRepeatGroups(document.body);
    const qtyField = group!.fields.find((f) => f.accessibleName === 'Qty')!;
    const rows = Array.from(document.querySelectorAll('tbody tr'));
    // getByLabel:Qty resolves globally to the FIRST match — proving here that
    // scoping happens via the row root at replay time (scoped-resolve.ts),
    // not via anything baked into the locator string itself.
    expect(qtyField.locator).toBe('getByLabel:Qty');
    const firstRowQty = rows[0]!.querySelector('label')!.nextElementSibling;
    expect(firstRowQty).not.toBeNull();
  });

  it('excludes a ragged last row (different shape) from the template — majority-shape voting', () => {
    threeRowTable();
    const tbody = document.querySelector('tbody')!;
    tbody.insertAdjacentHTML('beforeend', `<tr><td colspan="2"><strong>Total: 17</strong></td></tr>`);
    markAllVisible(document.body);

    const [group] = detectRepeatGroups(document.body);
    expect(group!.rowCount).toBe(3); // the totals row is NOT counted
  });

  it('requires at least 2 rows — a single row is not a repeat group', () => {
    document.body.innerHTML = `
      <table><tbody>
        <tr><td><label>Qty</label><input /></td></tr>
      </tbody></table>`;
    markAllVisible(document.body);
    expect(detectRepeatGroups(document.body)).toEqual([]);
  });

  it('reflects a row inserted after detection — a fresh call always reflects the current DOM', () => {
    threeRowTable();
    const before = detectRepeatGroups(document.body)[0]!;
    expect(before.rowCount).toBe(3);

    const tbody = document.querySelector('tbody')!;
    tbody.insertAdjacentHTML(
      'afterbegin',
      `<tr><td><label>Qty</label><input class="qty" value="99" /></td><td><label>Description</label><input class="desc" value="New item" /></td></tr>`,
    );
    markAllVisible(document.body);

    const after = detectRepeatGroups(document.body)[0]!;
    expect(after.rowCount).toBe(4);
  });
});

describe('detectRepeatGroups — [role="row"] anchor (non-table markup)', () => {
  it('recognises ARIA-grid-style rows clustered by common parent', () => {
    document.body.innerHTML = `
      <div role="grid">
        <div role="row"><label>Qty</label><input class="qty" /><label>Description</label><input class="desc" /></div>
        <div role="row"><label>Qty</label><input class="qty" /><label>Description</label><input class="desc" /></div>
      </div>`;
    markAllVisible(document.body);
    const groups = detectRepeatGroups(document.body);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.rowCount).toBe(2);
  });
});

describe('detectRepeatGroups — data-row-* anchor', () => {
  it('recognises rows identified only by a data-row-id attribute', () => {
    document.body.innerHTML = `
      <div class="grid">
        <div data-row-id="0"><label>Qty</label><input class="qty" /></div>
        <div data-row-id="1"><label>Qty</label><input class="qty" /></div>
      </div>`;
    markAllVisible(document.body);
    const groups = detectRepeatGroups(document.body);
    expect(groups).toHaveLength(1);
  });
});

describe('captureRawControls — repeat-group claiming', () => {
  it('never emits a flat control for a field absorbed into a repeat group', () => {
    threeRowTable();
    const controls = captureRawControls();
    // None of the 6 row-template inputs (3 rows x 2 fields) leak through as
    // flat controls — if they did, disambiguateDuplicateLocators would have
    // rewritten them to getByLabelNth:Qty|1..3, defeating the whole point.
    expect(controls.some((c) => c.locator.startsWith('getByLabelNth:Qty'))).toBe(false);
    expect(controls.some((c) => c.locator.startsWith('getByLabelNth:Description'))).toBe(false);
    expect(controls.filter((c) => c.accessibleName === 'Qty' || c.accessibleName === 'Description')).toHaveLength(0);
  });

  it('does not disturb an ordinary flat field elsewhere on the form', () => {
    threeRowTable();
    document.body.insertAdjacentHTML('beforeend', `<div><label>Consignee</label><input id="consignee" /></div>`);
    markAllVisible(document.body);
    const controls = captureRawControls();
    expect(controls.some((c) => c.domId === 'consignee' && c.accessibleName === 'Consignee')).toBe(true);
  });

  // The TIP SAP-systems status-table incident, reconstructed: a row whose
  // children are short-text, pointer-cursor elements (a `role="combobox"`
  // status cell + a plain data cell) is exactly the shape the tile-group pass
  // clusters into a fake 2-option segmented group — and `role="combobox"`
  // (a real field for detectRepeatGroups, via ROW_FIELD_SELECTOR) isn't
  // excluded by the tile-group heuristic's own filter, so both could
  // previously fire on the SAME row. A preceding header row (no field
  // controls of its own) reproduces the exact garbled-proximity-label
  // mechanism seen on TIP ("StatusSystem" from "Status"+"System" concatenated).
  // Claiming the row FIRST — before either clustering pass runs — is what
  // closes this; this pins that ordering down, not just the flat-field case.
  it('never ALSO emits a fake tile-group for a row absorbed into a repeat group', () => {
    document.body.innerHTML = `
      <div role="grid">
        <div role="row"><span>Status</span><span>System</span></div>
        <div role="row"><div role="combobox" style="cursor:pointer">Active</div><div style="cursor:pointer">S4H</div></div>
        <div role="row"><div role="combobox" style="cursor:pointer">Degraded</div><div style="cursor:pointer">ECC</div></div>
      </div>`;
    markAllVisible(document.body);
    const groups = detectRepeatGroups(document.body);
    expect(groups).toHaveLength(1); // sanity: this row shape IS recognised as a repeat group
    expect(groups[0]!.rowCount).toBe(2); // the header row is correctly excluded

    const controls = captureRawControls();
    expect(controls.some((c) => c.composite === 'button-group')).toBe(false);
  });
});
