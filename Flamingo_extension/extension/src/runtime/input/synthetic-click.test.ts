import { describe, it, expect, beforeEach } from 'vitest';
import { syntheticClickAt, synthClickElement } from './synthetic-click.js';

beforeEach(() => {
  document.body.innerHTML = '';
  document.elementFromPoint = (() => null) as typeof document.elementFromPoint;
});

describe('syntheticClickAt', () => {
  it('returns false when the point hits nothing', () => {
    expect(syntheticClickAt(10, 10)).toBe(false);
  });

  it('fires the full pointer/mouse sequence, ending in click, on whatever is at that point', () => {
    document.body.innerHTML = `<button id="b"></button>`;
    const el = document.getElementById('b')!;
    document.elementFromPoint = (() => el) as typeof document.elementFromPoint;
    const seen: string[] = [];
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      el.addEventListener(type, () => seen.push(type));
    }
    expect(syntheticClickAt(5, 5)).toBe(true);
    expect(seen).toEqual(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']);
  });

  it('moves focus to the nearest focusable ancestor, not a nested decorative element', () => {
    document.body.innerHTML = `<button id="b"><span id="icon"></span></button>`;
    const icon = document.getElementById('icon')!;
    const btn = document.getElementById('b')!;
    document.elementFromPoint = (() => icon) as typeof document.elementFromPoint;
    syntheticClickAt(5, 5);
    expect(document.activeElement).toBe(btn);
  });
});

describe('synthClickElement', () => {
  it('scrolls the element into view and fires the full click sequence, ending in a real .click()', () => {
    document.body.innerHTML = `<button id="b"></button>`;
    const el = document.getElementById('b') as HTMLButtonElement;
    let scrolled = false;
    el.scrollIntoView = () => { scrolled = true; };
    let clicked = 0;
    el.addEventListener('click', () => clicked++);
    synthClickElement(el);
    expect(scrolled).toBe(true);
    // One dispatched MouseEvent('click') plus one real .click() call.
    expect(clicked).toBe(2);
  });
});
