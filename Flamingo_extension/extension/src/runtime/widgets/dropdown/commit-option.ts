import { synthClickElement } from '../../input/synthetic-click.js';
import { deepQuerySelectorAll } from '../../dom/deep-query.js';
import { OPTION_CONTAINERS, floatingOptionPanels, isCreatableRow, isPlaceholderRow } from './option-panels.js';
import { findVisibleOption, type OptionContract } from './find-option.js';

// Click a dropdown option by its text, on the ELEMENT itself (no
// coordinates). This is race-free: a coordinate click can miss when the list
// scrolls/shifts between measuring and clicking (the "Automobiles instead of
// Corporate Offices" bug). Selecting an option needs only a click — the
// TRUSTED keystrokes that render the options happen separately — so a
// dispatched click is enough, and it always lands on the intended element.
export function clickOption(value: string, contract?: OptionContract): boolean {
  const el = findVisibleOption(value, contract);
  if (!el) return false;
  synthClickElement(el);
  return true;
}

// Pick a REAL option the dropdown currently offers, ignoring any typed value
// — clicks the first genuine option row in the open list and returns its
// text. Used ONLY at design time (dry-run / exploration) so a dropdown
// selects a value the FORM suggests instead of a fabricated one. Never used
// in the real operator fill (there the record's value must be matched
// exactly). Returns '' if no option is open.
export function pickFirstOption(contract?: OptionContract): string {
  const vw = window.innerWidth || 1920;
  const vh = window.innerHeight || 1080;
  const containerSel = contract?.optionContainer || OPTION_CONTAINERS;
  let containers = deepQuerySelectorAll(document, containerSel).filter((c) => {
    const el = c as HTMLElement;
    if (el.getClientRects().length === 0) return false;
    const r = el.getBoundingClientRect();
    return !(r.width > vw * 0.9 && r.height > vh * 0.9); // never the whole-page shell
  });
  // STRUCTURAL FALLBACK — the crux for widgets whose panel the class
  // heuristics don't recognise ("a suggestion is coming but it's not getting
  // selected"): find the options panel by SHAPE, not class — a floating
  // (absolute/fixed) overlay that is not the page shell and holds clickable
  // option rows. This is what lets us select a suggestion that visibly
  // appears in an unknown-markup dropdown.
  if (containers.length === 0) containers = floatingOptionPanels();
  if (containers.length === 0) return '';
  const rowSel = contract?.optionRow || '[role="option"], [cmdk-item], [data-value], li, [class*="cursor-pointer"]';
  const text = (e: Element): string => (e.textContent ?? '').replace(/\s+/g, ' ').trim();
  const clickable = (e: Element): boolean => {
    try {
      return getComputedStyle(e as HTMLElement).cursor === 'pointer' || e.getAttribute('role') === 'option' || e.hasAttribute('cmdk-item');
    } catch {
      return false;
    }
  };
  let rows = containers
    .flatMap((c) => deepQuerySelectorAll(c, rowSel))
    .filter((e) => (e as HTMLElement).getClientRects().length > 0 && !['INPUT', 'LABEL', 'TEXTAREA'].includes(e.tagName));
  // If the row selector matched nothing, fall back to the smallest clickable
  // leaves inside the panel (an option is a leaf-ish clickable row with short text).
  if (rows.length === 0) {
    rows = containers
      .flatMap((c) => deepQuerySelectorAll(c, '*'))
      .filter((e) => (e as HTMLElement).getClientRects().length > 0 && clickable(e) && e.childElementCount <= 3 && text(e).length > 0 && text(e).length < 80);
  }
  // Prefer role=option leaves; skip empty / placeholder rows AND creatable
  // actions. A "+ Create …" / "+ Add new …" row is entity CREATION (it opens
  // another form), never a value to pick — clicking it in a dry-run derails
  // onto a new dialog and loses the rest of the form. Skip those; pick a real
  // suggestion instead.
  const ranked = [...rows.filter((e) => e.getAttribute('role') === 'option'), ...rows];
  const chosen = ranked.find((e) => !isCreatableRow(text(e)) && !isPlaceholderRow(text(e)));
  if (!chosen) return '';
  const label = text(chosen);
  synthClickElement(chosen);
  return label;
}
