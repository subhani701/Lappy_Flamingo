import { describe, it, expect } from 'vitest';
import { setNativeValue, announce } from './native-value.js';

describe('setNativeValue', () => {
  it('sets .value on a plain, unpatched input', () => {
    document.body.innerHTML = `<input id="w" />`;
    const el = document.getElementById('w') as HTMLInputElement;
    setNativeValue(el, 'hello');
    expect(el.value).toBe('hello');
  });

  it('bypasses an instance-level accessor a framework installs on the node (React\'s value tracker), writing straight through the prototype setter', () => {
    document.body.innerHTML = `<input id="w" />`;
    const el = document.getElementById('w') as HTMLInputElement;
    const nativeGetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.get!;
    let instanceSetCalls = 0;
    // Shadow the instance property the way React's ChangeEventPlugin does —
    // a plain `el.value = x` would hit THIS setter, not the browser's own.
    Object.defineProperty(el, 'value', {
      set() { instanceSetCalls++; },
      get() { return nativeGetter.call(el); },
      configurable: true,
    });

    setNativeValue(el, 'hello');

    expect(instanceSetCalls).toBe(0); // never went through the instance override
    expect(nativeGetter.call(el)).toBe('hello'); // yet the real underlying value changed
  });

  it('best-effort assigns .value on a custom element with no native setter, without throwing', () => {
    const el = document.createElement('div');
    expect(() => setNativeValue(el, 'x')).not.toThrow();
  });
});

describe('announce', () => {
  it('dispatches both input and change events', () => {
    const el = document.createElement('input');
    const seen: string[] = [];
    el.addEventListener('input', () => seen.push('input'));
    el.addEventListener('change', () => seen.push('change'));
    announce(el);
    expect(seen).toEqual(['input', 'change']);
  });
});
