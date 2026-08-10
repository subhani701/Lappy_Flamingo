// The idempotency invariant: a re-run must never flip an already-correct
// checkbox back off. Native and ARIA checkboxes hold that invariant through
// different mechanisms — worth testing both.

import { describe, it, expect } from 'vitest';
import { applyCheck } from './apply-check.js';

describe('applyCheck — native checkbox', () => {
  it('sets checked = true', () => {
    document.body.innerHTML = `<input type="checkbox" id="c" />`;
    const el = document.getElementById('c') as HTMLInputElement;
    expect(applyCheck(el, true)).toBe(true);
    expect(el.checked).toBe(true);
  });

  it('is idempotent — setting the already-correct state changes nothing observable', () => {
    document.body.innerHTML = `<input type="checkbox" id="c" checked />`;
    const el = document.getElementById('c') as HTMLInputElement;
    applyCheck(el, true);
    expect(el.checked).toBe(true);
  });
});

describe('applyCheck — ARIA checkbox', () => {
  it('clicks the element when its current state does not match the wanted state', () => {
    document.body.innerHTML = `<div id="c" role="checkbox" aria-checked="false"></div>`;
    const el = document.getElementById('c')!;
    let clicks = 0;
    el.addEventListener('click', () => clicks++);
    applyCheck(el, true);
    expect(clicks).toBe(1);
  });

  it('does NOT click when already in the wanted state — the idempotency guarantee', () => {
    document.body.innerHTML = `<div id="c" role="checkbox" aria-checked="true"></div>`;
    const el = document.getElementById('c')!;
    let clicks = 0;
    el.addEventListener('click', () => clicks++);
    applyCheck(el, true);
    expect(clicks).toBe(0);
  });
});

describe('applyCheck — unsupported control', () => {
  it('returns false for a plain element with no checkbox semantics', () => {
    document.body.innerHTML = `<div id="c"></div>`;
    expect(applyCheck(document.getElementById('c')!, true)).toBe(false);
  });
});
