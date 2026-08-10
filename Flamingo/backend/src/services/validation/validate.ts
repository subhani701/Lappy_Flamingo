// The never-trust-the-LLM gate. Two separate checks, matching the pipeline:
//   validateDraftRecipe — STRUCTURAL: does the output match the schema? (Zod)
//   validateBindings    — SEMANTIC: does every bindsTo point at a real field?
//
// A draft must pass both before it goes anywhere.

import { draftRecipeSchema, type DraftRecipe } from '../../../../shared/recipe/recipe.js';

export type ValidationResult =
  | { ok: true; draft: DraftRecipe }
  | { ok: false; problems: string[] };

// Structural validation against the shared contract. Rejects anything that
// isn't a well-formed draft — wrong types, missing submit, malformed locators,
// a submit claiming idempotent:true, and so on.
export function validateDraftRecipe(input: unknown): ValidationResult {
  const parsed = draftRecipeSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      problems: parsed.error.issues.map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`),
    };
  }
  return { ok: true, draft: parsed.data };
}

// Semantic validation the schema cannot do: every step must bind to a field
// that actually exists in the record schema the caller supplied. The model is
// told the field list, but "told" is not "trusted".
export function validateBindings(draft: DraftRecipe, fieldNames: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  for (const step of draft.steps) {
    // click steps have no bindsTo (enforced by the schema); skip them here.
    if (step.bindsTo !== undefined && !fieldNames.has(step.bindsTo)) {
      problems.push(`step "${step.id}" binds to unknown record field "${step.bindsTo}"`);
    }
  }
  return problems;
}

// Submit is the one binding action, so the model may not invent a submit button
// (that is how the nav logo became "submit"). It must choose one of the actual
// buttons the normalizer found on the form. A prompt rule is a suggestion; this
// makes it a gate. (§4.1 step 5 still requires a human to confirm the choice.)
export function validateSubmitCandidate(draft: DraftRecipe, candidates: readonly string[]): string[] {
  if (candidates.length === 0) return []; // no candidates captured — nothing to check against
  const primary = draft.submit.locator.primary;
  const chosen = extractButtonName(primary);
  const matches = chosen !== null ? candidates.includes(chosen) : candidates.some((c) => primary.includes(c));
  if (matches) return [];
  return [
    `submit locator ${JSON.stringify(primary)} names no known button. It must be one of the page's submit candidates: ${candidates
      .map((c) => JSON.stringify(c))
      .join(', ')}`,
  ];
}

// Pull the button name out of a `getByRole:button[name="Submit"]`-style locator.
// Tolerates single, double, or no quotes. Returns null if there is no name=.
function extractButtonName(locator: string): string | null {
  const m = /name=(?:"([^"]+)"|'([^']+)'|([^\]]+))/.exec(locator);
  if (!m) return null;
  return (m[1] ?? m[2] ?? m[3] ?? '').trim() || null;
}
