import { evaluateSuccess } from '../../../../shared/success-check.js';
import { resolveOne } from '../locator/resolve.js';
import type { CheckableRecipe, SuccessResult } from '../types.js';

// Success detection — the four-condition check lives in the shared,
// unit-tested pure evaluator so the extension and the offline tests agree
// exactly. This wrapper handles only the DOM-level case the pure function
// can't: the confirmation region not being on the page at all.
export function checkSuccess(recipe: CheckableRecipe): SuccessResult {
  const check = recipe.successCheck;
  const region = resolveOne(check.readFrom);
  if (!region) {
    return { ok: false, phase: 'unknown', reason: `submitted, but ${check.readFrom} is not on the page — outcome UNKNOWN, verify manually` };
  }
  const out = evaluateSuccess(region.textContent ?? '', check);
  return out.phase === 'confirmed'
    ? { ok: true, phase: 'confirmed', confirmation: out.confirmation ?? '' }
    : { ok: false, phase: 'failed', reason: out.reason ?? 'success check failed' };
}
