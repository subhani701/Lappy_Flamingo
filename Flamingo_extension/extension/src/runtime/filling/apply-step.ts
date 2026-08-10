import type { Step } from '../../../../shared/recipe.js';
import { announce, setNativeValue } from '../dom/native-value.js';

// Commit one step's value onto its already-resolved element. Returns false
// for a genuine miss (a select whose options don't offer the value, a custom
// dropdown that can't be value-set) — never throws, so fill-form.ts can
// record it as a clean per-step failure.
//
// NOTE: the 'fill' branch below is currently unreachable from fillForm — text
// fields are filtered out and deferred to the trusted (CDP) layer before
// applyStep is ever called (see fill-form.ts). It is carried over unchanged
// from the original implementation rather than removed, since deleting a
// branch that could affect behavior is a decision for a separate change, not
// this structural refactor.
export function applyStep(element: Element, step: Step, value: unknown): boolean {
  if (step.action === 'fill') {
    // Clear then set through the native setter so framework value-tracking
    // (React/Vue/Angular) registers the change. Assigning .value directly
    // updates the DOM but not React's shadow value, so it gets reverted on
    // the next render. "Clear then set" keeps this idempotent.
    setNativeValue(element, '');
    setNativeValue(element, String(value));
    announce(element);
    return true;
  }

  if (step.action === 'select') {
    const wanted = String(value);

    // A native <select>: match an option by its visible TEXT or its value.
    // Data usually carries the human-readable label ("Indirect") while option
    // values are opaque codes ("2"), so matching value alone wrongly rejects
    // good data.
    if (element instanceof HTMLSelectElement && element.options.length > 0) {
      const option = Array.from(element.options).find(
        (o) => o.value === wanted || o.text.trim() === wanted || o.text.trim().toLowerCase() === wanted.toLowerCase(),
      );
      if (!option) return false; // a value the dropdown doesn't offer is a real miss
      setNativeValue(element, option.value);
      announce(element);
      return true;
    }

    // A combobox backed by a text input (no <option> list): set its text.
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      setNativeValue(element, wanted);
      if (element.value !== wanted) return false;
      announce(element);
      return true;
    }

    // A custom dropdown rendered as a button/div can't be value-set — it
    // needs a `combobox` step (trusted open + option click). Report a clean miss.
    return false;
  }

  if (step.action === 'check') {
    const wanted = Boolean(value);

    // Native checkbox: set the property (idempotent — set, never toggle).
    if (element instanceof HTMLInputElement && element.type === 'checkbox') {
      element.checked = wanted;
      announce(element);
      return true;
    }

    // ARIA toggle (role="checkbox"/"switch" on a button/div, or a plain
    // aria-pressed toggle button with neither role — all three are valid ARIA
    // ways to build a toggle, and each keeps its state in a DIFFERENT
    // attribute). State lives in that attribute and only changes on click.
    // Click ONLY when not already in the wanted state, so a re-run is a
    // no-op (idempotent) — same rule regardless of which attribute it is.
    const role = element.getAttribute('role');
    const stateAttr = role === 'checkbox' || role === 'switch' ? 'aria-checked' : element.hasAttribute('aria-pressed') ? 'aria-pressed' : null;
    if (stateAttr) {
      const current = element.getAttribute(stateAttr) === 'true';
      if (current !== wanted) (element as HTMLElement).click();
      return true;
    }

    return false;
  }

  return false;
}
