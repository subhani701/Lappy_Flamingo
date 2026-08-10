import { resolveChain } from '../locator/resolve.js';
import { halted, type FillableRecipe, type FillResult } from '../types.js';

// The one binding action, called explicitly after fill+verify — never inside
// fillForm. One attempt, never repeated: if the submit locator breaks, HALT —
// never healed, never guessed at.
export function submitRecipe(recipe: FillableRecipe): FillResult {
  const found = resolveChain(recipe.submit.locator);
  if (!found) {
    return halted([], 'the submit button could not be found — nothing further attempted');
  }
  (found.element as HTMLElement).click();
  return { ok: true, phase: 'submitted', steps: [] };
}
