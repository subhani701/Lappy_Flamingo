import { describe, it, expect } from 'vitest';
import type { Step } from '../../../../shared/recipe.js';
import { applyStep } from './apply-step.js';

function step(action: Step['action']): Step {
  return { id: 'x', action, locator: { primary: '#x', fallbacks: [] }, idempotent: true, required: true, inputTier: 'native' } as Step;
}

describe('applyStep — select', () => {
  it('matches a native <select> option by visible text (data carries labels, not codes)', () => {
    document.body.innerHTML = `<select id="s"><option value="1">Direct</option><option value="2">Indirect</option></select>`;
    const el = document.getElementById('s') as HTMLSelectElement;
    expect(applyStep(el, step('select'), 'Indirect')).toBe(true);
    expect(el.value).toBe('2');
  });

  it('reports a clean miss when the select does not offer the value', () => {
    document.body.innerHTML = `<select id="s"><option value="1">Direct</option></select>`;
    const el = document.getElementById('s') as HTMLSelectElement;
    expect(applyStep(el, step('select'), 'Nonexistent')).toBe(false);
  });

  it('sets a text-input-backed combobox\'s text directly', () => {
    document.body.innerHTML = `<input id="s" />`;
    const el = document.getElementById('s') as HTMLInputElement;
    expect(applyStep(el, step('select'), 'Sea Freight')).toBe(true);
    expect(el.value).toBe('Sea Freight');
  });

  it('reports a miss for a custom button/div dropdown (needs a combobox step instead)', () => {
    document.body.innerHTML = `<div id="s" role="button"></div>`;
    const el = document.getElementById('s')!;
    expect(applyStep(el, step('select'), 'Sea Freight')).toBe(false);
  });
});

describe('applyStep — check', () => {
  it('sets a native checkbox\'s .checked idempotently', () => {
    document.body.innerHTML = `<input type="checkbox" id="c" />`;
    const el = document.getElementById('c') as HTMLInputElement;
    expect(applyStep(el, step('check'), true)).toBe(true);
    expect(el.checked).toBe(true);
  });

  it('clicks an ARIA checkbox only when it is not already in the wanted state', () => {
    document.body.innerHTML = `<div id="c" role="checkbox" aria-checked="false"></div>`;
    const el = document.getElementById('c')!;
    let clicks = 0;
    el.addEventListener('click', () => clicks++);
    applyStep(el, step('check'), true);
    expect(clicks).toBe(1);
  });

  it('is a no-op (idempotent) when the ARIA checkbox is already in the wanted state', () => {
    document.body.innerHTML = `<div id="c" role="checkbox" aria-checked="true"></div>`;
    const el = document.getElementById('c')!;
    let clicks = 0;
    el.addEventListener('click', () => clicks++);
    applyStep(el, step('check'), true);
    expect(clicks).toBe(0);
  });

  it('clicks a role="switch" toggle only when its aria-checked differs from wanted', () => {
    document.body.innerHTML = `<button id="c" role="switch" aria-checked="false"></button>`;
    const el = document.getElementById('c')!;
    let clicks = 0;
    el.addEventListener('click', () => clicks++);
    applyStep(el, step('check'), true);
    expect(clicks).toBe(1);
  });

  it('clicks a plain aria-pressed toggle button (no role at all) only when it differs from wanted', () => {
    document.body.innerHTML = `<button id="c" aria-pressed="false"></button>`;
    const el = document.getElementById('c')!;
    let clicks = 0;
    el.addEventListener('click', () => clicks++);
    expect(applyStep(el, step('check'), true)).toBe(true);
    expect(clicks).toBe(1);
  });

  it('is idempotent for an aria-pressed toggle already in the wanted state', () => {
    document.body.innerHTML = `<button id="c" aria-pressed="true"></button>`;
    const el = document.getElementById('c')!;
    let clicks = 0;
    el.addEventListener('click', () => clicks++);
    applyStep(el, step('check'), true);
    expect(clicks).toBe(0);
  });
});

describe('applyStep — fill (unreachable from fillForm today, see fill-form.ts)', () => {
  it('clears then writes the value through the native setter', () => {
    document.body.innerHTML = `<input id="f" value="stale" />`;
    const el = document.getElementById('f') as HTMLInputElement;
    expect(applyStep(el, step('fill'), 'fresh')).toBe(true);
    expect(el.value).toBe('fresh');
  });
});
