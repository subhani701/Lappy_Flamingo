import { describe, it, expect, beforeEach } from 'vitest';
import { markVisible } from '../../test-helpers.js';
import { findVisibleOption, optionRect } from './find-option.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

function setUpListbox(rowsHtml: string): Element {
  document.body.innerHTML = `<div role="listbox" id="panel">${rowsHtml}</div>`;
  const panel = document.getElementById('panel')!;
  markVisible(panel, { width: 200, height: 200 });
  panel.querySelectorAll('*').forEach((el) => markVisible(el, { width: 150, height: 20 }));
  return panel;
}

describe('findVisibleOption', () => {
  it('matches a leaf row by exact text', () => {
    setUpListbox(`<div role="option">Sea Freight</div><div role="option">Air Freight</div>`);
    expect(findVisibleOption('Sea Freight')?.textContent).toBe('Sea Freight');
  });

  it('never falls back to a "+ Create/Add" row when the wanted value is an unrelated real option', () => {
    setUpListbox(`<div role="option">+ Add New Port</div>`);
    expect(findVisibleOption('Colombo')).toBeNull();
  });

  it('resolves the create row when the value itself is the create term', () => {
    setUpListbox(`<div role="option">+ Add New Port</div>`);
    expect(findVisibleOption('+ Add New Port')?.textContent).toBe('+ Add New Port');
  });

  it('prefers role="option" rows over other row-selector matches with the same text', () => {
    document.body.innerHTML = `
      <div role="listbox" id="panel">
        <span>Sea Freight</span>
        <div role="option">Sea Freight</div>
      </div>`;
    const panel = document.getElementById('panel')!;
    markVisible(panel, { width: 200, height: 200 });
    panel.querySelectorAll('*').forEach((el) => markVisible(el, { width: 150, height: 20 }));
    const found = findVisibleOption('Sea Freight');
    expect(found?.getAttribute('role')).toBe('option');
  });

  it('falls back to the structural floating-panel detector when no known container class matches', () => {
    document.body.innerHTML = `
      <div id="odd" style="position:absolute">
        <div class="cursor-pointer">Sea Freight</div>
      </div>`;
    const odd = document.getElementById('odd')!;
    const row = odd.querySelector('.cursor-pointer')!;
    markVisible(odd, { width: 200, height: 120 });
    markVisible(row, { width: 200, height: 24 });
    expect(findVisibleOption('Sea Freight')?.textContent).toBe('Sea Freight');
  });

  it('returns null when no dropdown is open at all', () => {
    expect(findVisibleOption('Sea Freight')).toBeNull();
  });

  it('falls back to the global heuristics when a learned contract container does not resolve on the page', () => {
    setUpListbox(`<div role="option">Sea Freight</div>`);
    const found = findVisibleOption('Sea Freight', { optionContainer: '.no-such-class' });
    expect(found?.textContent).toBe('Sea Freight');
  });
});

describe('optionRect', () => {
  it('returns the rect of the matched option', () => {
    const panel = setUpListbox(`<div role="option">Sea Freight</div>`);
    const row = panel.querySelector('[role="option"]')!;
    (row as HTMLElement).scrollIntoView = () => {};
    expect(optionRect('Sea Freight')).toEqual({ x: 0, y: 0, width: 150, height: 20 });
  });

  it('returns null when no option matches', () => {
    setUpListbox(`<div role="option">Air Freight</div>`);
    expect(optionRect('Sea Freight')).toBeNull();
  });
});
