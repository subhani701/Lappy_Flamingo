import { describe, it, expect } from 'vitest';
import { isContentEditable, insertContentEditableText, clearContentEditable } from './contenteditable.js';

describe('isContentEditable', () => {
  it('is true only for contenteditable="true"', () => {
    document.body.innerHTML = `<div id="a" contenteditable="true"></div><div id="b" contenteditable="false"></div><div id="c"></div>`;
    expect(isContentEditable(document.getElementById('a')!)).toBe(true);
    expect(isContentEditable(document.getElementById('b')!)).toBe(false);
    expect(isContentEditable(document.getElementById('c')!)).toBe(false);
  });
});

describe('insertContentEditableText', () => {
  it('inserts text into an empty contenteditable and fires a real input event', () => {
    document.body.innerHTML = `<div id="e" contenteditable="true"></div>`;
    const el = document.getElementById('e')!;
    let inputEvents = 0;
    el.addEventListener('input', () => inputEvents++);
    insertContentEditableText(el, 'Hello world');
    expect(el.textContent).toBe('Hello world');
    expect(inputEvents).toBeGreaterThanOrEqual(1);
  });

  it('inserts at the end when nothing is selected inside the element (execCommand unavailable in jsdom)', () => {
    document.body.innerHTML = `<div id="e" contenteditable="true">Existing: </div>`;
    const el = document.getElementById('e')!;
    insertContentEditableText(el, 'new text');
    expect(el.textContent).toBe('Existing: new text');
  });
});

describe('clearContentEditable', () => {
  it('empties the content and fires a real input event', () => {
    document.body.innerHTML = `<div id="e" contenteditable="true">Some existing rich text</div>`;
    const el = document.getElementById('e')!;
    let inputEvents = 0;
    el.addEventListener('input', () => inputEvents++);
    clearContentEditable(el);
    expect(el.textContent).toBe('');
    expect(inputEvents).toBe(1);
  });
});
