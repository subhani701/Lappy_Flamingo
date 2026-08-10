import { describe, it, expect } from 'vitest';
import type { Step } from '../../../../shared/recipe.js';
import type { FillableRecipe } from '../types.js';
import { readBack } from './read-back.js';

function recipe(steps: Step[]): FillableRecipe {
  return { readySelector: '#ready', steps, submit: { locator: { primary: '#submit', fallbacks: [] }, idempotent: false } };
}
function step(id: string, action: Step['action'], primary: string): Step {
  return { id, action, locator: { primary, fallbacks: [] }, idempotent: true, required: true } as unknown as Step;
}

describe('readBack', () => {
  it('reports a native checkbox as Yes/No from .checked', () => {
    document.body.innerHTML = `<input type="checkbox" id="c" checked />`;
    const [r] = readBack(recipe([step('c', 'check', '#c')]));
    expect(r).toEqual({ id: 'c', found: true, value: 'Yes' });
  });

  it('reports an ARIA checkbox from aria-checked when it is not a native input', () => {
    document.body.innerHTML = `<div id="c" role="checkbox" aria-checked="true"></div>`;
    const [r] = readBack(recipe([step('c', 'check', '#c')]));
    expect(r?.value).toBe('Yes');
  });

  it('reports a plain aria-pressed toggle button from aria-pressed', () => {
    document.body.innerHTML = `<button id="c" aria-pressed="true"></button>`;
    const [r] = readBack(recipe([step('c', 'check', '#c')]));
    expect(r?.value).toBe('Yes');
  });

  it('reports a native <select>\'s selected option TEXT', () => {
    document.body.innerHTML = `<select id="s"><option value="1">Direct</option><option value="2" selected>Indirect</option></select>`;
    const [r] = readBack(recipe([step('s', 'select', '#s')]));
    expect(r).toEqual({ id: 's', found: true, value: 'Indirect' });
  });

  it('prefers .value, falling back to visible text for a button-style dropdown with no value', () => {
    document.body.innerHTML = `<div id="d">Sea Freight</div>`;
    const [r] = readBack(recipe([step('d', 'select', '#d')]));
    expect(r).toEqual({ id: 'd', found: true, value: 'Sea Freight' });
  });

  it('reports not-found for a locator that does not resolve', () => {
    const [r] = readBack(recipe([step('missing', 'fill', '#missing')]));
    expect(r).toEqual({ id: 'missing', found: false, value: '' });
  });
});
