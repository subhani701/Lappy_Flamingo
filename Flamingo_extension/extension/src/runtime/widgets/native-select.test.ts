import { describe, it, expect } from 'vitest';
import { setNativeSelect } from './native-select.js';

describe('setNativeSelect', () => {
  it('matches an option by value or visible text and announces the change', () => {
    document.body.innerHTML = `<select id="s"><option value="1">Direct</option><option value="2">Indirect</option></select>`;
    const el = document.getElementById('s') as HTMLSelectElement;
    let changed = false;
    el.addEventListener('change', () => { changed = true; });
    expect(setNativeSelect('#s', 'Indirect')).toBe(true);
    expect(el.value).toBe('2');
    expect(changed).toBe(true);
  });

  it('returns false for a value the select does not offer', () => {
    document.body.innerHTML = `<select id="s"><option value="1">Direct</option></select>`;
    expect(setNativeSelect('#s', 'Nonexistent')).toBe(false);
  });

  it('returns false for a non-select element (nothing to explore)', () => {
    document.body.innerHTML = `<input id="s" />`;
    expect(setNativeSelect('#s', 'x')).toBe(false);
  });

  it('returns false for a select with no options', () => {
    document.body.innerHTML = `<select id="s"></select>`;
    expect(setNativeSelect('#s', 'x')).toBe(false);
  });
});
