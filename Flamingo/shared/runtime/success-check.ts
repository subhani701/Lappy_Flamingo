// §5.2 success detection — the four-condition check, as a PURE function so it is
// unit-testable offline against recorded confirmation/failure pages (Layer 1, §7.1)
// and shared by the run-time monitor. "Absence of an exception is not success":
// a run is CONFIRMED only when ALL hold —
//   1. a confirmation string is present in the configured region, AND
//   2. it matches the portal's confirmationRegex, AND
//   3. the expected success-marker text is present, AND
//   4. no known error markers are present.
// Anything else is a FAILURE to escalate (invariant #1). The DOM-level "region
// not on the page → UNKNOWN" case is handled by the monitor wrapper, not here.

import type { SuccessCheck } from '../recipe/recipe.js';

export interface SuccessOutcome {
  phase: 'confirmed' | 'failed';
  confirmation?: string;
  reason?: string;
}

export function evaluateSuccess(regionText: string, check: SuccessCheck): SuccessOutcome {
  const text = (regionText ?? '').trim();
  const hay = text.toLowerCase();

  // 4 — error markers first: an error page fails even if it also shows a number.
  const errors = check.errorMarkers.filter((m) => m && hay.includes(m.toLowerCase()));
  if (errors.length > 0) return { phase: 'failed', reason: `error markers present: ${errors.join(', ')}` };

  // 1 + 2 — a token in the region matches the confirmation shape.
  let pattern: RegExp;
  try {
    pattern = new RegExp(check.confirmationRegex);
  } catch {
    return { phase: 'failed', reason: `invalid confirmationRegex "${check.confirmationRegex}"` };
  }
  const confirmation = text.split(/\s+/).find((w) => pattern.test(w));
  if (!confirmation) return { phase: 'failed', reason: `no confirmation matching ${check.confirmationRegex}` };

  // 3 — required success wording present.
  const missing = check.mustContainText.filter((p) => p && !text.includes(p));
  if (missing.length > 0) return { phase: 'failed', reason: `expected wording missing: ${missing.join(', ')}` };

  return { phase: 'confirmed', confirmation };
}

// §5.2 box / invariant #5 — routing a FAILED run. If the success-check failed but
// every required locator still resolves, the recipe is intact and the portal
// genuinely rejected the booking (bad data, expired session, outage): a BUSINESS
// error that goes to a human queue and must NEVER be healed. Only a run that
// failed because a required locator no longer resolves is locator DRIFT → healer.
export type FailureClass = 'business-error' | 'locator-drift';

export function classifyRunFailure(allRequiredLocatorsResolve: boolean): FailureClass {
  return allRequiredLocatorsResolve ? 'business-error' : 'locator-drift';
}
