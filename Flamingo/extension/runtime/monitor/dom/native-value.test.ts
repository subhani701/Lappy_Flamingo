// React patches the INSTANCE's `value` setter, so a plain `el.value = x` never
// reaches its change-detection — the fix is calling the PROTOTYPE's setter
// directly. This is easy to silently regress (it looks redundant next to a
// plain assignment), so it gets a direct test.

import { describe, it, expect } from 'vitest';
import { setNativeValue, announce } from './native-value.js';

describe('setNativeValue', () => {
  it('sets the value via the prototype setter (observable as .value)', () => {
    document.body.innerHTML = `<input id="i" />`;
    const el = document.getElementById('i') as HTMLInputElement;
    setNativeValue(el, 'hello');
    expect(el.value).toBe('hello');
  });

  it('still sets a value on a control with no native value setter, without throwing', () => {
    document.body.innerHTML = `<div id="d"></div>`;
    const el = document.getElementById('d') as unknown as HTMLInputElement;
    expect(() => setNativeValue(el as unknown as Element, 'x')).not.toThrow();
  });
});

describe('announce', () => {
  it('dispatches both input and change events', () => {
    document.body.innerHTML = `<input id="i" />`;
    const el = document.getElementById('i')!;
    const seen: string[] = [];
    el.addEventListener('input', () => seen.push('input'));
    el.addEventListener('change', () => seen.push('change'));
    announce(el);
    expect(seen).toEqual(['input', 'change']);
  });
});
