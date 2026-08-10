import { activeRoot } from '../dom/scope.js';
import { deepQuerySelectorAll } from '../dom/deep-query.js';
import { normalizeLabel } from './by-label.js';

// Map ARIA roles to the native elements that carry them implicitly, so
// getByRole:heading resolves a real <h2>, not only [role="heading"].
const ROLE_SELECTORS: Record<string, string> = {
  button: 'button, input[type="submit"], input[type="button"], [role="button"]',
  heading: 'h1, h2, h3, h4, h5, h6, [role="heading"]',
  textbox: 'input, textarea, [role="textbox"]',
  // input[list] (a native datalist-backed field) has an IMPLICIT combobox
  // role per the ARIA-in-HTML mapping — no ARIA attributes required at all.
  combobox: 'select, input[list], [role="combobox"]',
  checkbox: 'input[type="checkbox"], [role="checkbox"]',
};

// `root`, when supplied, wins outright — a row-scoped RepeatGroup field
// resolution never needs the heading-searches-whole-document special case
// below (a heading never appears inside a row template).
export function findByRole(spec: string, root?: Document | Element): Element | null {
  const match = /^([a-zA-Z]+)(?:\[name=["']?(.+?)["']?\])?$/.exec(spec);
  if (!match) return null;

  const role = (match[1] ?? '').toLowerCase();
  const wantedName = match[2] === undefined ? undefined : normalizeLabel(match[2]);
  const selector = ROLE_SELECTORS[role] ?? `[role="${role}"]`;

  // Headings live outside the dialog (the modal's title bar) on some layouts,
  // so ready-checks search the whole document; fields/buttons scope to the dialog.
  const searchRoot = root ?? (role === 'heading' ? document : activeRoot());
  for (const element of deepQuerySelectorAll(searchRoot, selector)) {
    if (wantedName === undefined) return element;
    // `||`, not `??`: a void <input> always has textContent === '' (not
    // null/undefined), so `??` never reaches `.value` — dead code for
    // exactly the elements that need it. input[type=submit/button]'s
    // visible name IS its value attribute, per the WHATWG spec (a void
    // element renders no text content at all).
    const name = normalizeLabel(element.textContent || (element as HTMLInputElement).value || '');
    if (name === wantedName) return element;
  }
  return null;
}
