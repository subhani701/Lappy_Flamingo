import { describe, it, expect } from 'vitest';
import type { Step } from '../../../../shared/recipe.js';
import type { FillableRecipe } from '../types.js';
import { probeRecipe } from './probe-recipe.js';

function recipe(steps: Step[], submitPrimary = '#submit'): FillableRecipe {
  return { readySelector: '#ready', steps, submit: { locator: { primary: submitPrimary, fallbacks: [] }, idempotent: false } };
}
function step(id: string, primary: string, fallbacks: string[] = []): Step {
  return { id, action: 'fill', locator: { primary, fallbacks }, idempotent: true, required: true } as Step;
}

describe('probeRecipe', () => {
  it('resolves read-only, without filling or clicking anything', () => {
    document.body.innerHTML = `<div id="ready"></div><input id="w" value="untouched" /><button id="submit"></button>`;
    let clicked = false;
    document.getElementById('submit')!.addEventListener('click', () => { clicked = true; });
    probeRecipe(recipe([step('w', '#w')]));
    expect(clicked).toBe(false);
    expect((document.getElementById('w') as HTMLInputElement).value).toBe('untouched');
  });

  it('reports ready:false when the readySelector is not on the page', () => {
    document.body.innerHTML = `<button id="submit"></button>`;
    const probe = probeRecipe(recipe([], '#submit'));
    expect(probe.ready).toBe(false);
  });

  it('includes the submit locator in its own probe — a wrong submit target must be visible in a dry-run', () => {
    document.body.innerHTML = `<div id="ready"></div><button id="logo">Voltus</button>`;
    const probe = probeRecipe(recipe([], '#logo'));
    // A <button>'s implicit type is "submit"; its visible text carries in the
    // description — this is exactly what makes a dry-run catch "submit points
    // at the logo" instead of the real Save button.
    expect(probe.submit).toEqual({ id: 'submit', action: undefined, target: '#logo', resolved: true, matched: '<button[type=submit]> "Voltus"', usedFallback: false });
  });

  it('reports a step resolved on its fallback, with a short description of the matched element', () => {
    document.body.innerHTML = `<div id="ready"></div><input id="fallback-target" placeholder="Weight" />`;
    const probe = probeRecipe(recipe([step('w', '#gone', ['#fallback-target'])], '#gone2'));
    // NOTE: describe()'s value/placeholder fallback is unreachable for any
    // control (Element#textContent is '', never null, so the `??` chain
    // never advances past it) — carried over unchanged from the original,
    // like the dead applyStep 'fill' branch. The description is always just
    // the tag/type here, not the placeholder text a reader might expect.
    expect(probe.steps[0]).toEqual({
      id: 'w',
      action: 'fill',
      target: '#gone',
      resolved: true,
      matched: '<input[type=text]>',
      usedFallback: true,
    });
  });

  it('reports an unresolved step with resolved:false and no matched description', () => {
    document.body.innerHTML = `<div id="ready"></div>`;
    const probe = probeRecipe(recipe([step('w', '#missing')], '#missing-submit'));
    expect(probe.steps[0]).toEqual({ id: 'w', action: 'fill', target: '#missing', resolved: false });
  });
});
