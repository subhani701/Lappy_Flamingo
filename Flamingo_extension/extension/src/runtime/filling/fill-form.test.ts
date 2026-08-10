import { describe, it, expect } from 'vitest';
import type { Step } from '../../../../shared/recipe.js';
import type { FillableRecipe } from '../types.js';
import { fillForm } from './fill-form.js';

function recipe(steps: Step[]): FillableRecipe {
  return {
    readySelector: '#ready',
    steps,
    submit: { locator: { primary: '#submit', fallbacks: [] }, idempotent: false },
  };
}

function baseStep(partial: Partial<Step>): Step {
  return { id: 'x', locator: { primary: '#x', fallbacks: [] }, idempotent: true, required: true, ...partial } as Step;
}

describe('fillForm', () => {
  it('halts immediately when the readySelector is not on the page', () => {
    document.body.innerHTML = ``;
    const result = fillForm(recipe([]), {}, { dryRun: false });
    expect(result.phase).toBe('halted');
    expect(result.reason).toMatch(/not on this page/);
  });

  it('defers fill and combobox steps to the trusted layer — never applies them itself', () => {
    document.body.innerHTML = `<div id="ready"></div><input id="x" />`;
    const result = fillForm(recipe([baseStep({ action: 'fill', bindsTo: 'name', locator: { primary: '#x', fallbacks: [] } })]), { name: 'Acme' }, { dryRun: false });
    expect(result.steps[0]).toEqual({ id: 'x', action: 'fill', ok: false, note: 'deferred to trusted (CDP) layer' });
    expect((document.getElementById('x') as HTMLInputElement).value).toBe('');
  });

  it('also defers select-many steps — a multi-value control needs widget interaction, not a direct value-set', () => {
    document.body.innerHTML = `<div id="ready"></div><select id="x" multiple><option>Red</option></select>`;
    const result = fillForm(recipe([baseStep({ action: 'select-many', bindsTo: 'tags', locator: { primary: '#x', fallbacks: [] } })]), { tags: 'Red' }, { dryRun: false });
    expect(result.steps[0]).toEqual({ id: 'x', action: 'select-many', ok: false, note: 'deferred to trusted (CDP) layer' });
  });

  it('drives a click action via the full synthetic pointer sequence and never treats it as a value write', () => {
    document.body.innerHTML = `<div id="ready"></div><button id="x"></button>`;
    const btn = document.getElementById('x') as HTMLButtonElement;
    btn.scrollIntoView = () => {}; // jsdom has no layout engine and doesn't implement this
    let clicked = false;
    btn.addEventListener('click', () => { clicked = true; });
    const result = fillForm(recipe([baseStep({ action: 'click', locator: { primary: '#x', fallbacks: [] } })]), {}, { dryRun: false });
    expect(clicked).toBe(true);
    expect(result.steps[0]).toEqual({ id: 'x', action: 'click', ok: true, drift: false });
  });

  it('halts on a missing required field during a LIVE run', () => {
    document.body.innerHTML = `<div id="ready"></div>`;
    const result = fillForm(recipe([baseStep({ action: 'select', bindsTo: 'mode', locator: { primary: '#missing', fallbacks: [] } })]), { mode: 'Sea' }, { dryRun: false });
    expect(result.phase).toBe('halted');
    expect(result.reason).toMatch(/could not be located/);
  });

  it('records (but does not halt on) a missing required field during a DRY RUN, so every field is reported in one pass', () => {
    document.body.innerHTML = `<div id="ready"></div>`;
    const result = fillForm(recipe([baseStep({ action: 'select', bindsTo: 'mode', locator: { primary: '#missing', fallbacks: [] } })]), { mode: 'Sea' }, { dryRun: true });
    expect(result.phase).toBe('filled');
    expect(result.steps[0]).toEqual({ id: 'x', action: 'select', ok: false, note: 'field not found' });
  });

  it('an activation value wins over the record, even when the record has a value for the same bindsTo', () => {
    document.body.innerHTML = `<div id="ready"></div><select id="x"><option>A</option><option>B</option></select>`;
    const result = fillForm(recipe([baseStep({ action: 'select', activateWith: 'B', locator: { primary: '#x', fallbacks: [] } })]), {}, { dryRun: false });
    expect(result.steps[0]?.ok).toBe(true);
    expect((document.getElementById('x') as HTMLSelectElement).selectedOptions[0]?.text).toBe('B');
  });

  it('halts a required step with no data field for its bindsTo, during a live run', () => {
    document.body.innerHTML = `<div id="ready"></div><input id="x" />`;
    const result = fillForm(recipe([baseStep({ action: 'select', bindsTo: 'missingField', locator: { primary: '#x', fallbacks: [] } })]), {}, { dryRun: false });
    expect(result.phase).toBe('halted');
    expect(result.reason).toMatch(/has no value/);
  });

  it('halts a required step whose value applyStep rejects, during a live run', () => {
    document.body.innerHTML = `<div id="ready"></div><select id="x"><option value="1">A</option></select>`;
    const result = fillForm(recipe([baseStep({ action: 'select', bindsTo: 'mode', locator: { primary: '#x', fallbacks: [] } })]), { mode: 'NotAnOption' }, { dryRun: false });
    expect(result.phase).toBe('halted');
    expect(result.reason).toMatch(/could not be applied/);
  });

  it('records ok with a display value and flags drift when a step resolved on a fallback locator', () => {
    document.body.innerHTML = `<div id="ready"></div><input type="checkbox" id="fallback-target" />`;
    const result = fillForm(
      recipe([baseStep({ action: 'check', bindsTo: 'flag', locator: { primary: '#gone', fallbacks: ['#fallback-target'] } })]),
      { flag: true },
      { dryRun: false },
    );
    expect(result.ok).toBe(true);
    expect(result.steps[0]).toEqual({ id: 'x', action: 'check', ok: true, value: 'Yes', drift: true });
  });

  it('never clicks the submit locator — filling and submitting stay strictly separate', () => {
    document.body.innerHTML = `<div id="ready"></div><button id="submit"></button>`;
    let clicked = false;
    document.getElementById('submit')!.addEventListener('click', () => { clicked = true; });
    fillForm(recipe([]), {}, { dryRun: false });
    expect(clicked).toBe(false);
  });
});
