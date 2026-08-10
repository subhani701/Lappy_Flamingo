// clickLocator() is a thin composition (resolve-then-click) added to cut the
// message-round-trip count in the learn orchestrator's hot apply/revert
// loops — a single content-script call replacing the previous
// controlPoint + syntheticClickAt pair. These tests pin its behavior
// directly, independent of the messaging layer.

import { describe, it, expect, beforeEach } from 'vitest';
import { markVisible } from './test-helpers.js';
import { clickLocator, readControl, controlPoint, countRowContainers } from './monitor.js';

beforeEach(() => {
  document.body.innerHTML = '';
  document.elementFromPoint = (() => null) as typeof document.elementFromPoint;
});

describe('clickLocator', () => {
  it('returns false when the locator does not resolve — never throws', () => {
    expect(clickLocator('#missing')).toBe(false);
  });

  it('resolves the locator and clicks it in one call when the hit-test confirms the point', () => {
    document.body.innerHTML = `<button id="b"></button>`;
    const el = document.getElementById('b')!;
    el.scrollIntoView = () => {};
    markVisible(el, { x: 0, y: 0, width: 100, height: 20 });
    document.elementFromPoint = (() => el) as typeof document.elementFromPoint;
    let clicked = false;
    el.addEventListener('click', () => {
      clicked = true;
    });

    expect(clickLocator('#b')).toBe(true);
    expect(clicked).toBe(true);
  });

  it('returns false, and never clicks, when the resolved point actually hits an unrelated element', () => {
    document.body.innerHTML = `<button id="b"></button><div id="other"></div>`;
    const el = document.getElementById('b')!;
    const other = document.getElementById('other')!;
    el.scrollIntoView = () => {};
    markVisible(el, { x: 0, y: 0, width: 100, height: 20 });
    document.elementFromPoint = (() => other) as typeof document.elementFromPoint;
    let clicked = false;
    el.addEventListener('click', () => {
      clicked = true;
    });

    expect(clickLocator('#b')).toBe(false);
    expect(clicked).toBe(false);
  });
});

// The barrel's scope-aware wrappers (rectOf/controlPoint/readControl/...) are
// what content.ts actually calls for a RepeatGroup field — proving THESE,
// not just the locator-layer primitives underneath, stay row-scoped closes
// the loop from "the resolver works in isolation" to "the exported function
// the messaging layer dispatches to works end to end."
describe('row-scoped exports (RepeatGroup fields)', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <table class="line-items">
        <tbody>
          <tr id="row-a"><td><label>Qty</label><input class="qty" value="A" /></td></tr>
          <tr id="row-b"><td><label>Qty</label><input class="qty" value="B" /></td></tr>
        </tbody>
      </table>`;
    for (const el of Array.from(document.querySelectorAll('input'))) {
      (el as HTMLElement).scrollIntoView = () => {};
      markVisible(el, { x: 0, y: 0, width: 50, height: 20 });
    }
  });

  const rowLocator = { primary: 'table.line-items tbody tr', fallbacks: [] };

  it('readControl scoped to row 1 reads that row\'s value, never row 0\'s, despite an identical label', () => {
    expect(readControl('getByLabel:Qty', { rowLocator, rowIndex: 0 })).toEqual({ value: 'A', text: '' });
    expect(readControl('getByLabel:Qty', { rowLocator, rowIndex: 1 })).toEqual({ value: 'B', text: '' });
  });

  it('controlPoint scoped to a row resolves that row\'s control, not a sibling\'s', () => {
    document.elementFromPoint = ((x: number, y: number) => {
      void x;
      void y;
      return document.querySelector('#row-b .qty');
    }) as typeof document.elementFromPoint;
    const pt = controlPoint('getByLabel:Qty', { rowLocator, rowIndex: 1 });
    expect(pt).not.toBeNull();
  });

  it('countRowContainers reports the live row count for a rowLocator', () => {
    expect(countRowContainers(rowLocator)).toBe(2);
  });
});
