import { findByLabel, findByLabelNth } from './by-label.js';
import { findByRole } from './by-role.js';
import { deepQuerySelector } from '../dom/deep-query.js';

export interface Resolved {
  element: Element;
  usedFallback: boolean;
}

// `root`, when supplied, scopes getByLabel/getByRole and the bare CSS/xpath
// branch to it instead of the active dialog/whole document — this is the ONE
// change that makes row-scoped RepeatGroup field resolution possible: the
// exact same resolution logic, just handed a different starting point.
function resolveOne(locator: string, root?: Document | Element): Element | null {
  const colon = locator.indexOf(':');
  const strategy = colon === -1 ? '' : locator.slice(0, colon);
  const value = colon === -1 ? locator : locator.slice(colon + 1);

  if (strategy === 'getByLabel') return root ? findByLabel(value, root) : findByLabel(value);
  if (strategy === 'getByLabelNth') return findByLabelNth(value); // never row-scoped — refused inside a row template by the schema
  if (strategy === 'getByRole') return findByRole(value, root);

  // `css:` is an explicit, documented alternative to a bare selector (see
  // recipe.ts's LOCATOR_PREFIXES and its RepeatGroup rowLocator examples) —
  // strip it before handing off to querySelector, which has no notion of a
  // "css:" scheme and would otherwise throw on every single call. A bare
  // selector (no recognized prefix) is passed through unchanged, exactly as
  // before.
  const cssValue = strategy === 'css' ? value : locator;
  try {
    return deepQuerySelector(root ?? document, cssValue);
  } catch {
    return null;
  }
}

// Resolve a single locator string to its element. Exposed on the public API
// so the CDP layer can obtain a handle to the SAME element the recipe points
// at (for combobox steps it must drive with trusted events), keeping one
// resolver across both planes.
export function resolve(primary: string): Element | null {
  return resolveOne(primary);
}

// The ordered fallback chain: try primary, then each fallback, before
// declaring a step failed. Absorbs most drift with no AI call. Defensive
// against a recipe whose locator omits `fallbacks` entirely (the schema
// defaults it, but a hand-written one may not).
export function resolveChain(locator: { primary: string; fallbacks?: string[] }, root?: Document | Element): Resolved | null {
  const primary = resolveOne(locator.primary, root);
  if (primary) return { element: primary, usedFallback: false };
  for (const fallback of locator.fallbacks ?? []) {
    const candidate = resolveOne(fallback, root);
    if (candidate) return { element: candidate, usedFallback: true };
  }
  return null;
}

export { resolveOne };
