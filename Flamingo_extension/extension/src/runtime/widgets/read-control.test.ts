import { describe, it, expect } from 'vitest';
import { markVisible } from '../test-helpers.js';
import { readControl, focusedInScope } from './read-control.js';

describe('readControl', () => {
  it('reads .value and visible text', () => {
    document.body.innerHTML = `<input id="w" value="Sea Freight" />`;
    expect(readControl('#w')).toEqual({ value: 'Sea Freight', text: '' });
  });

  it('reads a button-style control\'s visible text when it has no .value', () => {
    document.body.innerHTML = `<div id="w">Sea Freight</div>`;
    expect(readControl('#w')).toEqual({ value: '', text: 'Sea Freight' });
  });

  it('returns empty for a locator that does not resolve', () => {
    expect(readControl('#missing')).toEqual({ value: '', text: '' });
  });
});

describe('focusedInScope', () => {
  it('is true when no dialog is open — the whole document is in scope regardless of focus', () => {
    document.body.innerHTML = ``;
    expect(focusedInScope()).toBe(true);
  });

  it('is true when focus is inside the open modal', () => {
    document.body.innerHTML = `<div role="dialog" id="d"><input id="w" /></div>`;
    markVisible(document.getElementById('d')!);
    document.getElementById('w')!.focus();
    expect(focusedInScope()).toBe(true);
  });

  it('is false when focus is outside the open modal (the background page)', () => {
    document.body.innerHTML = `<input id="bg" /><div role="dialog" id="d"></div>`;
    markVisible(document.getElementById('d')!);
    document.getElementById('bg')!.focus();
    expect(focusedInScope()).toBe(false);
  });
});
