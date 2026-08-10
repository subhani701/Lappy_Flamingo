import { describe, it, expect, beforeEach } from 'vitest';
import { resolveOne, resolveChain } from './resolve.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('resolveOne', () => {
  it('treats a locator with no recognized strategy prefix as a plain CSS selector', () => {
    document.body.innerHTML = `<input id="x" />`;
    expect(resolveOne('#x')).toBe(document.getElementById('x'));
  });

  it('dispatches getByLabel: locators to label resolution', () => {
    document.body.innerHTML = `<label>Category</label><input id="cat" />`;
    expect(resolveOne('getByLabel:Category')).toBe(document.getElementById('cat'));
  });

  it('dispatches getByRole: locators to role resolution', () => {
    document.body.innerHTML = `<button>Save</button>`;
    expect(resolveOne('getByRole:button[name="Save"]')).toBe(document.querySelector('button'));
  });

  it('returns null instead of throwing for an invalid CSS selector', () => {
    expect(resolveOne(':::not-valid:::')).toBeNull();
  });
});

describe('resolveChain', () => {
  it('prefers the primary locator, marking usedFallback false', () => {
    document.body.innerHTML = `<input id="primary" /><input id="fallback" />`;
    const found = resolveChain({ primary: '#primary', fallbacks: ['#fallback'] });
    expect(found).toEqual({ element: document.getElementById('primary'), usedFallback: false });
  });

  it('falls through to the first resolving fallback, marking usedFallback true', () => {
    document.body.innerHTML = `<input id="fallback" />`;
    const found = resolveChain({ primary: '#primary', fallbacks: ['#also-missing', '#fallback'] });
    expect(found).toEqual({ element: document.getElementById('fallback'), usedFallback: true });
  });

  it('returns null when neither the primary nor any fallback resolves', () => {
    expect(resolveChain({ primary: '#nope', fallbacks: ['#also-nope'] })).toBeNull();
  });

  it('tolerates a missing fallbacks array', () => {
    expect(resolveChain({ primary: '#nope' })).toBeNull();
  });
});
