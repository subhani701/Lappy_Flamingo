// fillForm's halt semantics are the safety boundary between "the recipe
// mismatched the page" and "keep going": outside dry-run, a missing REQUIRED
// locator/value stops the whole run rather than submitting a half-filled form.
// A dry-run — which never submits — instead records every miss and continues,
// so a developer sees the full picture in one pass.

import { describe, it, expect, beforeEach } from 'vitest';
import { fillForm } from './fill-form.js';
import type { FillableRecipe } from '../types.js';
import type { Step } from '../../../../shared/recipe/recipe.js';

beforeEach(() => {
  document.body.innerHTML = '<form id="ready"></form>';
});

// Fill in the recipe-schema fields this test suite never varies (idempotent,
// inputTier), so each test case only spells out what it's actually testing.
function step(overrides: Pick<Step, 'id' | 'action' | 'locator'> & Partial<Step>): Step {
  return { idempotent: true, inputTier: 'native', ...overrides } as Step;
}

function recipe(steps: Step[]): FillableRecipe {
  return {
    readySelector: '#ready',
    steps,
    submit: { locator: { primary: 'button#submit', fallbacks: [] }, idempotent: false },
  };
}

describe('fillForm', () => {
  it('halts immediately when the readySelector is not on the page', () => {
    document.body.innerHTML = '';
    const result = fillForm(recipe([]), {}, { dryRun: false });
    expect(result.phase).toBe('halted');
    expect(result.ok).toBe(false);
  });

  it('fills a native select and reports success', () => {
    document.body.innerHTML = `
      <form id="ready">
        <select id="mode"><option value="sea">Sea</option><option value="air">Air</option></select>
      </form>
    `;
    const result = fillForm(
      recipe([step({ id: 'mode', action: 'select', locator: { primary: '#mode', fallbacks: [] }, bindsTo: 'mode', required: true })]),
      { mode: 'Air' },
      { dryRun: false },
    );
    expect(result.ok).toBe(true);
    expect(result.phase).toBe('filled');
    expect((document.getElementById('mode') as HTMLSelectElement).value).toBe('air');
  });

  it('halts on a required step whose locator does not resolve, outside dry-run', () => {
    const result = fillForm(
      recipe([step({ id: 'missing', action: 'select', locator: { primary: '#nope', fallbacks: [] }, bindsTo: 'x', required: true })]),
      { x: 'y' },
      { dryRun: false },
    );
    expect(result.phase).toBe('halted');
    expect(result.reason).toContain('missing');
  });

  it('does NOT halt on the same miss during a dry-run — it records and continues', () => {
    document.body.innerHTML = `
      <form id="ready">
        <select id="mode"><option value="sea">Sea</option></select>
      </form>
    `;
    const result = fillForm(
      recipe([
        step({ id: 'missing', action: 'select', locator: { primary: '#nope', fallbacks: [] }, bindsTo: 'x', required: true }),
        step({ id: 'mode', action: 'select', locator: { primary: '#mode', fallbacks: [] }, bindsTo: 'mode', required: true }),
      ]),
      { x: 'y', mode: 'Sea' },
      { dryRun: true },
    );
    expect(result.phase).toBe('filled');
    expect(result.steps.map((s) => s.id)).toEqual(['missing', 'mode']);
    expect(result.steps[0]?.ok).toBe(false);
    expect(result.steps[1]?.ok).toBe(true);
  });

  it('does not halt on a missing OPTIONAL (required:false) step', () => {
    const result = fillForm(
      recipe([step({ id: 'optional', action: 'select', locator: { primary: '#nope', fallbacks: [] }, bindsTo: 'x', required: false })]),
      { x: 'y' },
      { dryRun: false },
    );
    expect(result.phase).toBe('filled');
    expect(result.ok).toBe(false); // the miss is still recorded as not-ok
  });

  it('defers combobox/fill/upload steps to the trusted layer instead of touching the DOM', () => {
    document.body.innerHTML = `<form id="ready"><input id="text-field" /></form>`;
    const result = fillForm(
      recipe([step({ id: 'name', action: 'fill', locator: { primary: '#text-field', fallbacks: [] }, bindsTo: 'name', required: true })]),
      { name: 'Acme Corp' },
      { dryRun: false },
    );
    expect(result.steps[0]).toMatchObject({ id: 'name', ok: false, note: 'deferred to trusted (CDP) layer' });
    expect((document.getElementById('text-field') as HTMLInputElement).value).toBe(''); // untouched
  });

  it('never submits — no click is dispatched on the submit locator', () => {
    document.body.innerHTML = `<form id="ready"><button id="submit-btn">Save</button></form>`;
    let clicked = false;
    document.getElementById('submit-btn')!.addEventListener('click', () => {
      clicked = true;
    });
    fillForm(recipe([]), {}, { dryRun: false });
    expect(clicked).toBe(false);
  });

  it('runs a click-action step via a synthetic click, without halting the run', () => {
    document.body.innerHTML = `<form id="ready"><button id="add-row">Add</button></form>`;
    let clicked = false;
    document.getElementById('add-row')!.addEventListener('click', () => {
      clicked = true;
    });
    const result = fillForm(
      recipe([step({ id: 'add', action: 'click', locator: { primary: '#add-row', fallbacks: [] }, required: false })]),
      {},
      { dryRun: false },
    );
    expect(clicked).toBe(true);
    expect(result.steps[0]).toMatchObject({ id: 'add', ok: true });
  });
});
