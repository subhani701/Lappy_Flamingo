import { describe, it, expect } from 'vitest';
import { syntheticType } from './synthetic-type.js';

describe('syntheticType', () => {
  it('types character by character into the focused input, committing through the native setter', () => {
    document.body.innerHTML = `<input id="w" />`;
    const el = document.getElementById('w') as HTMLInputElement;
    el.focus();
    expect(syntheticType('Hi')).toBe(true);
    expect(el.value).toBe('Hi');
  });

  it('appends onto existing text rather than replacing it', () => {
    document.body.innerHTML = `<input id="w" value="Sea " />`;
    const el = document.getElementById('w') as HTMLInputElement;
    el.focus();
    syntheticType('Freight');
    expect(el.value).toBe('Sea Freight');
  });

  it('sets a constrained input (e.g. type=number) whole, never character by character', () => {
    document.body.innerHTML = `<input id="w" type="number" />`;
    const el = document.getElementById('w') as HTMLInputElement;
    el.focus();
    let inputEvents = 0;
    el.addEventListener('input', () => inputEvents++);
    syntheticType('2023');
    expect(el.value).toBe('2023');
    expect(inputEvents).toBe(1); // one whole-value input event, not one per character
  });

  it('inserts the whole string in one go into a focused contenteditable, not character by character', () => {
    document.body.innerHTML = `<div id="w" contenteditable="true"></div>`;
    const el = document.getElementById('w')!;
    el.focus();
    let inputEvents = 0;
    el.addEventListener('input', () => inputEvents++);
    expect(syntheticType('Hello rich text')).toBe(true);
    expect(el.textContent).toBe('Hello rich text');
    expect(inputEvents).toBe(1);
  });

  it('is a harmless no-op typed onto <body> when nothing is focused (document.activeElement defaults to body, never null)', () => {
    document.body.innerHTML = '';
    expect(syntheticType('x')).toBe(true);
  });

  it('respects a keydown listener that calls preventDefault — the character is suppressed, exactly as a real key would be', () => {
    document.body.innerHTML = `<input id="w" />`;
    const el = document.getElementById('w') as HTMLInputElement;
    el.focus();
    el.addEventListener('keydown', (e) => e.preventDefault());
    syntheticType('x');
    expect(el.value).toBe('');
  });
});
