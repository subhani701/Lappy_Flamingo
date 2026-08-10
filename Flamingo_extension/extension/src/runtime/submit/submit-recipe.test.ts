import { describe, it, expect } from 'vitest';
import type { FillableRecipe } from '../types.js';
import { submitRecipe } from './submit-recipe.js';

function recipe(primary: string, fallbacks: string[] = []): FillableRecipe {
  return { readySelector: '#ready', steps: [], submit: { locator: { primary, fallbacks }, idempotent: false } };
}

describe('submitRecipe', () => {
  it('clicks the resolved submit element', () => {
    document.body.innerHTML = `<button id="save"></button>`;
    let clicked = false;
    document.getElementById('save')!.addEventListener('click', () => { clicked = true; });
    const result = submitRecipe(recipe('#save'));
    expect(clicked).toBe(true);
    expect(result).toEqual({ ok: true, phase: 'submitted', steps: [] });
  });

  it('halts — never guesses — when the submit locator cannot be found', () => {
    const result = submitRecipe(recipe('#missing'));
    expect(result.phase).toBe('halted');
    expect(result.reason).toMatch(/could not be found/);
  });

  it('follows the fallback chain like any other locator', () => {
    document.body.innerHTML = `<button id="fallback"></button>`;
    let clicked = false;
    document.getElementById('fallback')!.addEventListener('click', () => { clicked = true; });
    const result = submitRecipe(recipe('#gone', ['#fallback']));
    expect(clicked).toBe(true);
    expect(result.ok).toBe(true);
  });
});
