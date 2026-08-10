import type { Step } from '../../../../shared/recipe/recipe.js';
import type { FillableRecipe, LocatorProbe, RecipeProbe } from '../types.js';
import { resolveOne, resolveChain } from '../locator/resolve.js';
import { collapseWhitespace } from '../dom/element-text.js';

// Resolve every locator READ-ONLY: no filling, no clicking. Critically this
// includes the SUBMIT locator, so a dry-run reports whether submit points at
// the real button or (the classic bug) the logo — a green dry-run must never
// hide a wrong submit. Runs the exact same resolver the filler uses.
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

// A short, human-readable description of a resolved element, for the probe report.
function describe(element: Element): string {
  const el = element as HTMLInputElement;
  const tag = element.tagName.toLowerCase();
  const type = el.type ? `[type=${el.type}]` : '';
  const text = collapseWhitespace(element.textContent || el.value || el.placeholder || '').slice(0, 50);
  return `<${tag}${type}>${text ? ` "${text}"` : ''}`;
}
