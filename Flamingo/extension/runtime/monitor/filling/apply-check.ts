import { announce } from '../dom/native-value.js';

// Idempotency invariant: a re-run must never flip an already-correct checkbox
// back off. Native and ARIA checkboxes need different mechanisms to hold that
// invariant, since only one of them exposes a settable property.
export function applyCheck(element: Element, checked: boolean): boolean {
  // Native checkbox: set the property directly — inherently idempotent.
  if (element instanceof HTMLInputElement && element.type === 'checkbox') {
    element.checked = checked;
    announce(element);
    return true;
  }

  // ARIA checkbox (role="checkbox" on a button/div, as this portal uses): state
  // lives in aria-checked and only changes on CLICK, so click ONLY when not
  // already in the wanted state.
  if (element.getAttribute('role') === 'checkbox') {
    const current = element.getAttribute('aria-checked') === 'true';
    if (current !== checked) (element as HTMLElement).click();
    return true;
  }

  return false;
}
