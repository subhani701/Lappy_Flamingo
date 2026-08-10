// Field validation probing (§4.1's "what would break this field" question,
// answered WITHOUT ever clicking Submit) — the safe alternative to a
// submit-and-see fuzzer. Never dispatches a submit event, never calls
// `.submit()`/`.requestSubmit()`, never clicks the submit button.
//
// Why this is safe where a fuzzer isn't: everything the browser's native
// constraint-validation API (`checkValidity()`/`validationMessage`) reports —
// required, type mismatch (email/url), min/max/step, pattern, minlength/
// maxlength — is computed PURELY CLIENT-SIDE, live, from attributes already
// on the element; reading it triggers no network request and no backend
// side effect. A `blur`/`focusout` dispatch is what makes a React/Vue-style
// on-blur validator (which many SPA forms use INSTEAD of native constraints)
// run too — still a plain DOM event, not a submit. What this can NEVER see
// is server-side-only validation (by definition only computable by an actual
// submit) — an honest, permanent gap, not something to fuzz around.
//
// Reversible by construction: every probed field is restored to its original
// value before this returns, exactly the click-observe-revert discipline
// orchestrator.ts's exploreReveals already uses for trigger buttons — this is
// the same discipline applied to VALUES instead of clicks.

import { resolveChain } from '../runtime/locator/resolve.js';
import { setNativeValue, announce } from '../runtime/dom/native-value.js';
import { isCredentialField } from './capture.js';

export interface FieldValidationProbe {
  locator: string;
  accessibleName: string;
  probedValue: string;
  heldValue: string;
  valid: boolean;
  validationMessage: string;
  ariaInvalid: boolean;
  describedByText: string;
}

export interface ValidationProbeTarget {
  locator: string;
  accessibleName: string;
}

// Live, native-DOM decision — needs no capture-time attribute plumbing: by
// the time this runs, the element is already resolved, so its real
// required/type/maxLength/min/max/pattern are read directly off it. Exported
// for unit testing; not meant to be called outside probeOneField below.
export function probeValueFor(el: Element): string | null {
  if (!(el instanceof HTMLInputElement) && !(el instanceof HTMLTextAreaElement)) return null;
  // Already blank AND required: the emptiness itself is the probe — nothing
  // to fill, just read the required message off the current state.
  if (el.required) return '';
  if (el instanceof HTMLInputElement) {
    if (el.maxLength > 0) return 'x'.repeat(el.maxLength + 1); // one char over the hard cap
    if (el.type === 'number') {
      if (el.max !== '') return String(Number(el.max) + 1);
      if (el.min !== '') return String(Number(el.min) - 1);
    }
    if (el.type === 'email') return 'not-an-email';
    if (el.type === 'url') return 'not a url';
    if (el.pattern) return '§invalid§'; // deliberately unlikely to satisfy any realistic pattern
  }
  return null; // nothing constrained on this field worth probing
}

// aria-describedby's resolved text — a common accessible-error-message
// wiring (an initially-empty <span id="err-x"> that a validator fills in on
// failure, referenced by the field's aria-describedby). Reading it AFTER
// probing is the evidence signal for a CUSTOM/JS-driven message that native
// checkValidity() can't see (checkValidity only knows the browser's OWN
// constraint vocabulary, not a framework's bespoke validator).
function describedByTextOf(el: Element): string {
  const ids = el.getAttribute('aria-describedby');
  if (!ids) return '';
  return ids
    .split(/\s+/)
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function probeOneField(target: ValidationProbeTarget, settleMs: number): Promise<FieldValidationProbe | null> {
  const resolved = resolveChain({ primary: target.locator, fallbacks: [] });
  if (!resolved) return null;
  const el = resolved.element;
  // Defense in depth: never fill a credential field even with throwaway
  // probe data, even if a caller's target list slipped one through — the
  // same posture as capture.ts's value redaction.
  if (isCredentialField(el)) return null;
  if ((el as HTMLInputElement).disabled || el.hasAttribute('readonly')) return null;

  const probeValue = probeValueFor(el);
  if (probeValue === null) return null;

  const originalValue = 'value' in el ? String((el as HTMLInputElement).value) : '';

  // .blur() is a no-op unless the element currently HAS focus — true in real
  // browsers too, not just jsdom — so a blur-triggered validator (the common
  // React/Vue on-blur pattern) would silently never fire without this.
  (el as HTMLElement).focus?.();
  setNativeValue(el, '');
  setNativeValue(el, probeValue);
  announce(el);
  (el as HTMLElement).blur?.();
  el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));

  await new Promise((r) => setTimeout(r, settleMs));

  const anyEl = el as HTMLInputElement;
  const result: FieldValidationProbe = {
    locator: target.locator,
    accessibleName: target.accessibleName,
    probedValue: probeValue,
    heldValue: 'value' in anyEl ? String(anyEl.value) : '',
    valid: typeof anyEl.checkValidity === 'function' ? anyEl.checkValidity() : true,
    validationMessage: typeof anyEl.validationMessage === 'string' ? anyEl.validationMessage : '',
    ariaInvalid: el.getAttribute('aria-invalid') === 'true',
    describedByText: describedByTextOf(el),
  };

  // Restore, unconditionally — a probe must never leave the form changed,
  // whether or not resolution/read succeeded cleanly.
  setNativeValue(el, '');
  setNativeValue(el, originalValue);
  announce(el);

  return result;
}

// Probe every target field with ONE boundary/format value each, never
// touching Submit. Best-effort per field: a field that fails to resolve, has
// nothing worth probing, or turns out to be a credential field is silently
// skipped (never a hard error — one unprobeable field must not abort the rest).
export async function probeFieldValidation(targets: ValidationProbeTarget[], settleMs = 300): Promise<FieldValidationProbe[]> {
  const out: FieldValidationProbe[] = [];
  for (const target of targets) {
    try {
      const result = await probeOneField(target, settleMs);
      if (result) out.push(result);
    } catch {
      /* best-effort — one field's probe failure never aborts the rest */
    }
  }
  return out;
}
