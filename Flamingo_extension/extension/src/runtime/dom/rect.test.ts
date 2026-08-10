import { describe, it, expect, beforeEach } from 'vitest';
import { markVisible } from '../test-helpers.js';
import { rectOf, rectOfEl } from './rect.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('rectOfEl', () => {
  it('scrolls the element into view and returns its rect', () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    markVisible(el, { x: 10, y: 20, width: 100, height: 50 });
    let scrolled = false;
    el.scrollIntoView = () => { scrolled = true; };
    expect(rectOfEl(el)).toEqual({ x: 10, y: 20, width: 100, height: 50 });
    expect(scrolled).toBe(true);
  });
});

describe('rectOf', () => {
  it('resolves the locator, then returns its rect', () => {
    document.body.innerHTML = `<input id="w" />`;
    const el = document.getElementById('w')!;
    el.scrollIntoView = () => {};
    markVisible(el, { x: 1, y: 2, width: 3, height: 4 });
    expect(rectOf('#w')).toEqual({ x: 1, y: 2, width: 3, height: 4 });
  });

  it('returns null when the locator does not resolve', () => {
    expect(rectOf('#missing')).toBeNull();
  });
});
