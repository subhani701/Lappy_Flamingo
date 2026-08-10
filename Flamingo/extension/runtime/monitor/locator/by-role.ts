// Resolve a control by ARIA role (+ optional accessible name), the
// `getByRole:role[name="..."]` locator strategy — mirrors Playwright's
// `getByRole` closely enough that recipes read the same way either tool wrote them.

import { activeRoot } from '../dom/active-root.js';
import { normalizeLabel } from './by-label.js';

// Map ARIA roles to the native elements that carry them implicitly, so
// `getByRole:heading` resolves a real `<h2>`, not only `[role="heading"]`.
const ROLE_SELECTORS: Record<string, string> = {
  button: 'button, input[type="submit"], input[type="button"], [role="button"]',
  heading: 'h1, h2, h3, h4, h5, h6, [role="heading"]',
  textbox: 'input, textarea, [role="textbox"]',
  combobox: 'select, [role="combobox"]',
  checkbox: 'input[type="checkbox"], [role="checkbox"]',
};

// `rootOverride` lets a repeat-group row/option field resolve within its own
// row container instead of the whole active-dialog scope. Omitted, behavior
// is unchanged: headings search the whole document, everything else the dialog.
export function findByRole(spec: string, rootOverride?: ParentNode): Element | null {
  const match = /^([a-zA-Z]+)(?:\[name=["']?(.+?)["']?\])?$/.exec(spec);
  if (!match) return null;

  const role = (match[1] ?? '').toLowerCase();
  const wantedName = match[2] === undefined ? undefined : normalizeLabel(match[2]);
  const selector = ROLE_SELECTORS[role] ?? `[role="${role}"]`;

  // Headings live outside the dialog (the modal's title bar) on some layouts, so
  // ready-checks search the whole document; fields/buttons scope to the dialog
  // (or the given row/option container, when one is supplied).
  const root = rootOverride ?? (role === 'heading' ? document : activeRoot());
  for (const element of Array.from(root.querySelectorAll(selector))) {
    if (wantedName === undefined) return element;
    const name = normalizeLabel(element.textContent || (element as HTMLInputElement).value || '');
    if (name === wantedName) return element;
  }
  return null;
}
