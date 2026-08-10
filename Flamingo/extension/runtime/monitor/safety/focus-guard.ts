import { activeRoot } from '../dom/active-root.js';

// True when focus is inside the active dialog — a guard so trusted/synthetic
// keystrokes can never land in the background page behind a modal.
export function focusedInScope(): boolean {
  const active = document.activeElement;
  if (!active) return false;
  const root = activeRoot();
  return root === document ? true : (root as Element).contains(active);
}
