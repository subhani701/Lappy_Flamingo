// Phase E (§5.2) — a real successCheck is DRAFTED from a confirmation page (the
// "second map-fields pass"), not hand-written. Round-trip: the drafted check must
// classify the confirmation page as confirmed and the failure page as failed. And
// the §5.2 box routes a failed-but-intact run to a human, never the healer.
import { describe, it, expect } from 'vitest';
import { draftSuccessCheck, inferConfirmationRegex } from '../../shared/draft-success-check.js';
import { evaluateSuccess, classifyRunFailure } from '../../shared/success-check.js';

// What the mock actually renders (§7.2): confirmation + a failure page.
const CONFIRMATION = 'CALOGI dnata Cargo Air Waybill Booking Booking confirmed CAL-27751494';
const FAILURE = 'CALOGI dnata Cargo Booking failed Please correct the errors below and resubmit';

describe('Phase E — inferConfirmationRegex', () => {
  it('generalises a token into a shape regex', () => {
    expect(inferConfirmationRegex('CAL-27751494')).toBe('^[A-Z]{3}-\\d{6,}$');
    expect(inferConfirmationRegex('SUS-000123')).toBe('^[A-Z]{3}-\\d{4,}$');
  });
});

describe('Phase E — draftSuccessCheck from a captured page', () => {
  const drafted = draftSuccessCheck(CONFIRMATION, [FAILURE]);

  it('drafts a real regex, a success phrase, and error markers', () => {
    expect(new RegExp(drafted.confirmationRegex).test('CAL-27751494')).toBe(true);
    expect(new RegExp(drafted.confirmationRegex).test('.+')).toBe(false); // not the placeholder
    expect(drafted.mustContainText.join(' ').toLowerCase()).toContain('confirmed');
    expect(drafted.errorMarkers.some((m) => /failed|correct the errors/i.test(m))).toBe(true);
  });

  it('ROUND-TRIP: the drafted check confirms the confirmation page', () => {
    const out = evaluateSuccess(CONFIRMATION, drafted);
    expect(out.phase).toBe('confirmed');
    expect(out.confirmation).toBe('CAL-27751494');
  });

  it('ROUND-TRIP: the drafted check FAILS the error page (invariant #1)', () => {
    expect(evaluateSuccess(FAILURE, drafted).phase).toBe('failed');
  });
});

describe('Phase E — §5.2 failure routing (invariant #5)', () => {
  it('failed run with intact locators → business error (never healed)', () => {
    expect(classifyRunFailure(true)).toBe('business-error');
  });
  it('failed run with a missing locator → locator drift (heal candidate)', () => {
    expect(classifyRunFailure(false)).toBe('locator-drift');
  });
});
