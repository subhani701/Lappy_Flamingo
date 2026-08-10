import { describe, it, expect } from 'vitest';
import { setNativeMultiSelect } from './native-multi-select.js';

describe('setNativeMultiSelect', () => {
  it('selects exactly the matching options by visible text, deselecting the rest', () => {
    document.body.innerHTML = `
      <select id="s" multiple>
        <option value="r">Red</option>
        <option value="g" selected>Green</option>
        <option value="b">Blue</option>
      </select>`;
    const el = document.getElementById('s') as HTMLSelectElement;
    let changed = false;
    el.addEventListener('change', () => { changed = true; });

    expect(setNativeMultiSelect('#s', ['Red', 'Blue'])).toBe(true);

    expect(Array.from(el.options).map((o) => o.selected)).toEqual([true, false, true]);
    expect(changed).toBe(true);
  });

  it('matches by option VALUE too, not only visible text', () => {
    document.body.innerHTML = `<select id="s" multiple><option value="r">Red</option><option value="b">Blue</option></select>`;
    setNativeMultiSelect('#s', ['r']);
    const el = document.getElementById('s') as HTMLSelectElement;
    expect(Array.from(el.options).map((o) => o.selected)).toEqual([true, false]);
  });

  it('returns false when NONE of the wanted values are real options', () => {
    document.body.innerHTML = `<select id="s" multiple><option value="r">Red</option></select>`;
    expect(setNativeMultiSelect('#s', ['Purple'])).toBe(false);
  });

  it('returns false for a single-select (not multiple)', () => {
    document.body.innerHTML = `<select id="s"><option value="r">Red</option></select>`;
    expect(setNativeMultiSelect('#s', ['Red'])).toBe(false);
  });

  it('returns false for a non-select element', () => {
    document.body.innerHTML = `<input id="s" />`;
    expect(setNativeMultiSelect('#s', ['Red'])).toBe(false);
  });

  it('returns false when the locator does not resolve', () => {
    expect(setNativeMultiSelect('#missing', ['Red'])).toBe(false);
  });
});
