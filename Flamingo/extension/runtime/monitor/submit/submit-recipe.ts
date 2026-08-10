import type { FillableRecipe, FillResult } from '../types.js';
import { halted } from '../fill-result.js';
import { resolveChain } from '../locator/resolve.js';

// The one binding action — called explicitly after fill+verify, never inside
// fillForm. One attempt, never repeated (design doc §3.3/§10.2): a submit that
// silently retried could double-book a real, binding freight record.
export function submitRecipe(recipe: FillableRecipe): FillResult {
  const found = resolveChain(recipe.submit.locator);
  if (!found) {
    // If the submit locator breaks, HALT — never healed, never guessed at (§6.1).
    return halted([], 'the submit button could not be found — nothing further attempted');
  }
  (found.element as HTMLElement).click();
  return { ok: true, phase: 'submitted', steps: [] };
}
