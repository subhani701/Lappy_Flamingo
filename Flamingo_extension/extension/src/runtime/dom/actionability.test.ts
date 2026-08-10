import { describe, it, expect, beforeEach } from 'vitest';
import { markVisible } from '../test-helpers.js';
import { controlPoint, submitPoint, focusControl } from './actionability.js';

beforeEach(() => {
  document.body.innerHTML = '';
  // jsdom does not implement elementFromPoint at all (no layout engine), so
  // there is nothing for vi.spyOn to wrap — each test assigns it directly.
  document.elementFromPoint = (() => null) as typeof document.elementFromPoint;
});

function mockHitTest(target: Element | null): void {
  document.elementFromPoint = (() => target) as typeof document.elementFromPoint;
}

describe('controlPoint', () => {
  it('returns null when the locator does not resolve', () => {
    expect(controlPoint('#missing')).toBeNull();
  });

  it('returns null when the resolved element has zero size', () => {
    document.body.innerHTML = `<button id="b"></button>`;
    const el = document.getElementById('b')!;
    el.scrollIntoView = () => {};
    markVisible(el, { width: 0, height: 0 });
    expect(controlPoint('#b')).toBeNull();
  });

  it('returns the centre point when the hit-test lands on the control itself', () => {
    document.body.innerHTML = `<button id="b"></button>`;
    const el = document.getElementById('b')!;
    el.scrollIntoView = () => {};
    markVisible(el, { x: 0, y: 0, width: 100, height: 20 });
    mockHitTest(el);
    expect(controlPoint('#b')).toEqual({ x: 50, y: 10 });
  });

  it('returns null when the point would hit a different, unrelated element (a stale rect)', () => {
    document.body.innerHTML = `<button id="b"></button><div id="other"></div>`;
    const el = document.getElementById('b')!;
    const other = document.getElementById('other')!;
    el.scrollIntoView = () => {};
    markVisible(el, { x: 0, y: 0, width: 100, height: 20 });
    mockHitTest(other);
    expect(controlPoint('#b')).toBeNull();
  });
});

describe('submitPoint', () => {
  function setUpButton(attrs: { disabled?: boolean; width?: number; height?: number } = {}): HTMLButtonElement {
    document.body.innerHTML = `<button id="b">Save</button>`;
    const el = document.getElementById('b') as HTMLButtonElement;
    el.scrollIntoView = () => {};
    if (attrs.disabled) el.disabled = true;
    markVisible(el, { x: 0, y: 0, width: attrs.width ?? 100, height: attrs.height ?? 20 });
    return el;
  }

  it('returns null when the locator is gone (caller HALTs)', async () => {
    expect(await submitPoint('#missing')).toBeNull();
  });

  it('reports disabled before waiting on animation frames', async () => {
    setUpButton({ disabled: true });
    expect(await submitPoint('#b')).toEqual({ ready: false, reason: 'disabled' });
  });

  it('reports not visible when the box is empty after the stability check', async () => {
    setUpButton({ width: 0, height: 0 });
    expect(await submitPoint('#b')).toEqual({ ready: false, reason: 'not visible' });
  });

  it('is ready once attached, stable, enabled, and the hit-test lands on it', async () => {
    const el = setUpButton();
    mockHitTest(el);
    expect(await submitPoint('#b')).toEqual({ ready: true, x: 50, y: 10 });
  });

  it('reports covered when the hit-test lands on something else', async () => {
    document.body.innerHTML = `<button id="b">Save</button><div id="overlay"></div>`;
    const el = document.getElementById('b') as HTMLButtonElement;
    const overlay = document.getElementById('overlay')!;
    el.scrollIntoView = () => {};
    markVisible(el, { x: 0, y: 0, width: 100, height: 20 });
    mockHitTest(overlay);
    expect(await submitPoint('#b')).toEqual({ ready: false, reason: 'covered' });
  });
});

describe('focusControl', () => {
  it('resolves and focuses the control, returning true', () => {
    document.body.innerHTML = `<button id="b">Save</button>`;
    const el = document.getElementById('b') as HTMLButtonElement;
    el.scrollIntoView = () => {};
    expect(focusControl('#b')).toBe(true);
    expect(document.activeElement).toBe(el);
  });

  it('returns false when the locator does not resolve', () => {
    expect(focusControl('#missing')).toBe(false);
  });
});
