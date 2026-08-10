import type { Step } from '../../../../shared/recipe.js';
import { resolveChain, resolveOne } from '../locator/resolve.js';
import type { FillableRecipe } from '../types.js';

// One locator's resolution, read-only (dry-run / recipe-probe layer).
export interface LocatorProbe {
  id: string; // the step id, or 'submit'
  action?: Step['action'];
  target: string; // the primary locator we tried to resolve
  resolved: boolean;
  matched?: string; // a short description of the element it landed on
  usedFallback?: boolean;
}

export interface RecipeProbe {
  ready: boolean;
  readySelector: string;
  steps: LocatorProbe[];
  submit: LocatorProbe;
}

// A short, human-readable description of a resolved element, for the report.
function describe(element: Element): string {
  const el = element as HTMLInputElement;
  const tag = element.tagName.toLowerCase();
  const type = el.type ? `[type=${el.type}]` : '';
  const text = (element.textContent ?? el.value ?? el.placeholder ?? '').replace(/\s+/g, ' ').trim().slice(0, 50);
  return `<${tag}${type}>${text ? ` "${text}"` : ''}`;
}

// Resolve every locator READ-ONLY: no filling, no clicking. Critically this
// includes the SUBMIT locator, so a dry-run reports whether submit points at
// the real button or (the classic bug) the logo — a green dry-run must never
// hide a wrong submit. This runs the same resolver the filler uses.
export function probeRecipe(recipe: FillableRecipe): RecipeProbe {
  const probe = (id: string, chain: { primary: string; fallbacks: string[] }, action?: Step['action']): LocatorProbe => {
    const found = resolveChain(chain);
    if (!found) return { id, action, target: chain.primary, resolved: false };
    return { id, action, target: chain.primary, resolved: true, matched: describe(found.element), usedFallback: found.usedFallback };
  };
  return {
    ready: resolveOne(recipe.readySelector) !== null,
    readySelector: recipe.readySelector,
    steps: recipe.steps.map((s) => probe(s.id, s.locator, s.action)),
    submit: probe('submit', recipe.submit.locator),
  };
}
