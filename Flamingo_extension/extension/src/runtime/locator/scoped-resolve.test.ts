// The actual fix for the wrong-row-corruption bug lives here: row identity is
// "whichever element matches the row-container locator right now, in
// position i" — re-derived live on every call, never a count/index frozen at
// learn time. These tests pin down the two properties that matter:
//   1. resolveRowContainers() always reflects the CURRENT DOM, not a snapshot.
//   2. resolveWithin() finds a field WITHIN one specific row, even when every
//      other row shares the exact same label text (the scenario that broke
//      getByLabelNth — this must not repeat here).

import { describe, it, expect, beforeEach } from 'vitest';
import { resolveRowContainers, resolveWithin, resolveChainWithin, countRowContainers } from './scoped-resolve.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

function threeRowTable(): void {
  document.body.innerHTML = `
    <table class="line-items">
      <tbody>
        <tr id="row-a"><td><label>Qty</label><input class="qty" value="A" /></td></tr>
        <tr id="row-b"><td><label>Qty</label><input class="qty" value="B" /></td></tr>
        <tr id="row-c"><td><label>Qty</label><input class="qty" value="C" /></td></tr>
      </tbody>
    </table>`;
}

describe('resolveRowContainers', () => {
  it('resolves every current row, in document order', () => {
    threeRowTable();
    const rows = resolveRowContainers({ primary: 'table.line-items tbody tr' });
    expect(rows.map((r) => r.id)).toEqual(['row-a', 'row-b', 'row-c']);
  });

  it('reflects a row inserted AFTER the initial resolve — never a frozen count', () => {
    threeRowTable();
    const before = resolveRowContainers({ primary: 'table.line-items tbody tr' });
    expect(before).toHaveLength(3);

    const tbody = document.querySelector('table.line-items tbody')!;
    tbody.insertAdjacentHTML('afterbegin', `<tr id="row-new"><td><label>Qty</label><input class="qty" value="NEW" /></td></tr>`);

    const after = resolveRowContainers({ primary: 'table.line-items tbody tr' });
    expect(after.map((r) => r.id)).toEqual(['row-new', 'row-a', 'row-b', 'row-c']);
  });

  it('falls through to a fallback locator when the primary matches nothing', () => {
    document.body.innerHTML = `<div class="fallback-rows"><div class="item">x</div></div>`;
    const rows = resolveRowContainers({ primary: 'table.does-not-exist tr', fallbacks: ['.fallback-rows .item'] });
    expect(rows).toHaveLength(1);
  });

  it('returns an empty array when nothing matches at all', () => {
    expect(resolveRowContainers({ primary: 'table.nope tr' })).toEqual([]);
  });

  it('resolves a "css:"-prefixed rowLocator identically to a bare one — the documented alternative form', () => {
    threeRowTable();
    const rows = resolveRowContainers({ primary: 'css:table.line-items tbody tr' });
    expect(rows.map((r) => r.id)).toEqual(['row-a', 'row-b', 'row-c']);
  });
});

describe('countRowContainers', () => {
  it('reports the live count', () => {
    threeRowTable();
    expect(countRowContainers({ primary: 'table.line-items tbody tr' })).toBe(3);
  });
});

describe('resolveWithin — the actual fix: scoped to ONE row, never leaks to another', () => {
  it('resolves the Qty field belonging to the SPECIFIC row passed as root, not any other row sharing the same label', () => {
    threeRowTable();
    const rowB = document.getElementById('row-b')!;
    const found = resolveWithin(rowB, 'getByLabel:Qty') as HTMLInputElement;
    expect(found.value).toBe('B');
  });

  it('resolving within row A never returns row B or C\'s control, even though all three share the identical label text', () => {
    threeRowTable();
    const rowA = document.getElementById('row-a')!;
    const rowC = document.getElementById('row-c')!;
    const foundInA = resolveWithin(rowA, 'getByLabel:Qty') as HTMLInputElement;
    const foundInC = resolveWithin(rowC, 'getByLabel:Qty') as HTMLInputElement;
    expect(foundInA.value).toBe('A');
    expect(foundInC.value).toBe('C');
    expect(foundInA).not.toBe(foundInC);
  });

  it('returns null when the field does not exist within that specific row', () => {
    threeRowTable();
    const rowA = document.getElementById('row-a')!;
    expect(resolveWithin(rowA, 'getByLabel:Nonexistent')).toBeNull();
  });

  it('also scopes a bare CSS selector to the row root', () => {
    threeRowTable();
    const rowB = document.getElementById('row-b')!;
    const found = resolveWithin(rowB, '.qty') as HTMLInputElement;
    expect(found.value).toBe('B');
  });
});

describe('resolveChainWithin', () => {
  it('resolves the primary within the row root when it matches', () => {
    threeRowTable();
    const rowB = document.getElementById('row-b')!;
    const found = resolveChainWithin(rowB, { primary: 'getByLabel:Qty', fallbacks: [] });
    expect((found?.element as HTMLInputElement).value).toBe('B');
    expect(found?.usedFallback).toBe(false);
  });

  it('falls back within the SAME row root when the primary does not resolve there', () => {
    document.body.innerHTML = `<div id="row-x"><input class="qty" value="X" /></div>`;
    const row = document.getElementById('row-x')!;
    const found = resolveChainWithin(row, { primary: 'getByLabel:Missing', fallbacks: ['.qty'] });
    expect((found?.element as HTMLInputElement).value).toBe('X');
    expect(found?.usedFallback).toBe(true);
  });
});
