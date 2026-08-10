// Resolve a recipe locator string to a DOM element.
//
// A locator is `strategy:value` (`getByLabel:...`, `getByRole:...`) or, with no
// recognized prefix, a plain CSS selector — so a hand-authored `#id` locator
// works unchanged alongside learner-generated ones.

import { findByLabel } from './by-label.js';
import { findByRole } from './by-role.js';
import { activeRoot } from '../dom/active-root.js';

export interface Resolved {
  element: Element;
  usedFallback: boolean;
}

// `root`, when given, scopes resolution to that element instead of the active
// dialog (getByLabel/getByRole) or the whole document (a plain CSS selector) —
// used to resolve a repeat-group field within its own row/option container so
// "Qty" finds THIS row's Qty, not the first Qty anywhere on the page.
export function resolveOne(locator: string, root?: ParentNode): Element | null {
  const colon = locator.indexOf(':');
  const strategy = colon === -1 ? '' : locator.slice(0, colon);
  const value = colon === -1 ? locator : locator.slice(colon + 1);

  if (strategy === 'getByLabel') return findByLabel(value, root);
  if (strategy === 'getByRole') return findByRole(value, root);

  try {
    return (root ?? document).querySelector(locator);
  } catch {
    return null;
  }
}

// Try the primary locator, then each fallback in order (§3.2's locator ladder).
// `usedFallback: true` signals the portal moved — the recipe still works, but
// via a less specific locator than the one the learner captured.
export function resolveChain(locator: { primary: string; fallbacks?: string[] }, root?: ParentNode): Resolved | null {
  const primary = resolveOne(locator.primary, root);
  if (primary) return { element: primary, usedFallback: false };
  // Defensive against a recipe whose locator omits `fallbacks` entirely (the
  // schema defaults it, but a hand-written one may not).
  for (const fallback of locator.fallbacks ?? []) {
    const candidate = resolveOne(fallback, root);
    if (candidate) return { element: candidate, usedFallback: true };
  }
  return null;
}

// Every CURRENT match for a plain CSS container selector, scoped to the active
// dialog by default — used to find "the Nth row/option container" in a repeat
// group. Always queries the live DOM; callers must re-resolve on every
// operation rather than caching an element across a run, so a row
// inserted/removed between two fills can never make "row 3" silently mean a
// different physical row than it did a moment ago (the exact bug this exists
// to avoid — see shared/recipe/repeat.ts's doc comment).
export function resolveAll(selector: string, root: ParentNode = activeRoot()): Element[] {
  try {
    return Array.from(root.querySelectorAll(selector));
  } catch {
    return [];
  }
}
