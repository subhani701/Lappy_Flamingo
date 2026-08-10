import { describe, it, expect } from 'vitest';
import { keyInit, syntheticKey } from './synthetic-key.js';

describe('keyInit', () => {
  it('builds a single-letter key with a Key* code and matching keyCode', () => {
    const init = keyInit('a');
    expect(init.code).toBe('KeyA');
    expect(init.keyCode).toBe(65);
    expect(init.which).toBe(65);
  });
  it('builds a single-digit key with a Digit* code', () => {
    expect(keyInit('7').code).toBe('Digit7');
  });
  it('builds a named key (Enter) from the lookup table', () => {
    const init = keyInit('Enter');
    expect(init.code).toBe('Enter');
    expect(init.keyCode).toBe(13);
  });
});

describe('syntheticKey', () => {
  it('dispatches keydown/keyup on the focused element', () => {
    document.body.innerHTML = '<input id="f" />';
    const el = document.getElementById('f') as HTMLInputElement;
    el.focus();
    const seen: string[] = [];
    el.addEventListener('keydown', () => seen.push('keydown'));
    el.addEventListener('keyup', () => seen.push('keyup'));
    syntheticKey('Tab');
    expect(seen).toEqual(['keydown', 'keyup']);
  });
  it('also fires keypress for Enter (some autocompletes commit on it)', () => {
    document.body.innerHTML = '<input id="f" />';
    const el = document.getElementById('f') as HTMLInputElement;
    el.focus();
    const seen: string[] = [];
    el.addEventListener('keypress', () => seen.push('keypress'));
    syntheticKey('Enter');
    expect(seen).toEqual(['keypress']);
  });
  it('falls back to document.body when nothing is focused', () => {
    document.body.innerHTML = '';
    expect(() => syntheticKey('Escape')).not.toThrow();
  });
});
