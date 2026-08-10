import type { OptionContract } from '../../types.js';
import { synthClickElement } from '../../input/synthetic-click.js';
import { findVisibleOption } from './option-containers.js';

// Click a dropdown option by its text, on the ELEMENT itself (no coordinates).
// This is race-free: a coordinate click can miss when the list scrolls/shifts
// between measuring and clicking (the "Automobiles instead of Corporate
// Offices" bug). Selecting an option needs only a click — the TRUSTED
// keystrokes that render the options happen separately — so a dispatched click
// is enough, and it always lands on the intended element.
export function clickOption(value: string, contract?: OptionContract): boolean {
  const el = findVisibleOption(value, contract);
  if (!el) return false;
  synthClickElement(el);
  return true;
}
