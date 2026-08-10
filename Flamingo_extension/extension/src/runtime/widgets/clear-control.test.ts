import { describe, it, expect } from 'vitest';
import { clearControl } from './clear-control.js';

describe('clearControl', () => {
  it('empties a text input and announces the change', () => {
    document.body.innerHTML = `<input id="w" value="stale query" />`;
    const el = document.getElementById('w') as HTMLInputElement;
    let changed = false;
    el.addEventListener('input', () => { changed = true; });
    expect(clearControl('#w')).toBe(true);
    expect(el.value).toBe('');
    expect(changed).toBe(true);
  });

  it('empties a contenteditable rich-text surface and announces the change', () => {
    document.body.innerHTML = `<div id="w" contenteditable="true">Some stale rich text</div>`;
    const el = document.getElementById('w')!;
    let changed = false;
    el.addEventListener('input', () => { changed = true; });
    expect(clearControl('#w')).toBe(true);
    expect(el.textContent).toBe('');
    expect(changed).toBe(true);
  });

  it('is a no-op for a non-text control, but still returns true', () => {
    document.body.innerHTML = `<div id="w" role="checkbox" aria-checked="true"></div>`;
    expect(clearControl('#w')).toBe(true);
  });

  it('returns false when the locator does not resolve', () => {
    expect(clearControl('#missing')).toBe(false);
  });
});
