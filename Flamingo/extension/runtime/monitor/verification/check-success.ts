import { evaluateSuccess } from '../../../../shared/runtime/success-check.js';
import type { CheckableRecipe, SuccessResult } from '../types.js';
import { resolveOne } from '../locator/resolve.js';

// The four-condition success check (design doc §5.2). The DOM-level "region
// not on the page" case is decided here (→ UNKNOWN, verify manually); the
// actual confirmed/failed decision is delegated to the shared, pure evaluator
// so the extension and the offline Layer-1 tests agree exactly.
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
