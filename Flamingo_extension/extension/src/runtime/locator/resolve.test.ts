import { describe, it, expect, beforeEach } from 'vitest';
import { resolve, resolveOne, resolveChain } from './resolve.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('resolveOne / resolve', () => {
  it('dispatches getByLabel: to label resolution', () => {
    document.body.innerHTML = `<div class="field"><label>Weight</label><input id="w" /></div>`;
    expect(resolveOne('getByLabel:Weight')).toBe(document.getElementById('w'));
    expect(resolve('getByLabel:Weight')).toBe(document.getElementById('w'));
  });

  it('dispatches getByLabelNth: to positional label resolution', () => {
    document.body.innerHTML = `
      <div class="field"><label>Accounting</label><input id="a1" /></div>
      <div class="field"><label>Accounting</label><input id="a2" /></div>`;
    expect(resolveOne('getByLabelNth:Accounting|2')).toBe(document.getElementById('a2'));
  });

  it('dispatches getByRole: to role resolution', () => {
    document.body.innerHTML = `<button id="b">Save</button>`;
    expect(resolveOne('getByRole:button[name="Save"]')).toBe(document.getElementById('b'));
  });

  it('treats an unrecognized prefix as a bare CSS selector', () => {
    document.body.innerHTML = `<input id="w" />`;
    expect(resolveOne('#w')).toBe(document.getElementById('w'));
  });

  it('strips a "css:" prefix before resolving — the documented alternative to a bare selector', () => {
    document.body.innerHTML = `<input id="w" />`;
    expect(resolveOne('css:#w')).toBe(document.getElementById('w'));
  });

  it('returns null (not throw) for an invalid CSS selector', () => {
    expect(resolveOne(':::not-a-selector')).toBeNull();
  });
});

describe('resolveChain', () => {
  it('prefers the primary locator and reports no fallback used', () => {
    document.body.innerHTML = `<input id="w" />`;
    const found = resolveChain({ primary: '#w', fallbacks: ['#missing'] });
    expect(found).toEqual({ element: document.getElementById('w'), usedFallback: false });
  });

  it('falls through to the first working fallback in order', () => {
    document.body.innerHTML = `<input id="w" />`;
    const found = resolveChain({ primary: '#missing-1', fallbacks: ['#missing-2', '#w'] });
    expect(found).toEqual({ element: document.getElementById('w'), usedFallback: true });
  });

  it('is defensive against a locator with no fallbacks array at all', () => {
    document.body.innerHTML = `<input id="w" />`;
    expect(resolveChain({ primary: '#w' })).toEqual({ element: document.getElementById('w'), usedFallback: false });
  });

  it('returns null when primary and every fallback miss', () => {
    expect(resolveChain({ primary: '#a', fallbacks: ['#b', '#c'] })).toBeNull();
  });
});
