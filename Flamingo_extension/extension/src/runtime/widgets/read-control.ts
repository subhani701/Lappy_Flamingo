import { resolveOne } from '../locator/resolve.js';
import { activeRoot } from '../dom/scope.js';

// Read a control's committed state for verify: its .value and its visible text.
export function readControl(primary: string, root?: Document | Element): { value: string; text: string } {
  const el = resolveOne(primary, root);
  if (!el) return { value: '', text: '' };
  const input = el as HTMLInputElement;
  return { value: input.value ?? '', text: (el.textContent ?? '').replace(/\s+/g, ' ').trim() };
}

// True when focus is inside the active dialog — a guard so trusted
// keystrokes can never land in the background page behind a modal. A
// row-scoped caller (RepeatGroup field) passes the row root instead — a
// STRICTER guard than the dialog-wide default, confirming a typed keystroke
// can only land in the correct row's control, not merely somewhere in the
// same modal.
export function focusedInScope(root?: Document | Element): boolean {
  const active = document.activeElement;
  if (!active) return false;
  const scope = root ?? activeRoot();
  return scope === document ? true : (scope as Element).contains(active);
}
