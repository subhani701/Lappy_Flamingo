// Row-scoped resolution for RepeatGroup fields (shared/recipe.ts) — the fix
// for the wrong-row-corruption bug: a repeated table row's identity is
// "whichever DOM element currently matches the row-container locator, in
// position i", re-derived live on EVERY call, never a count or index frozen
// at learn time. See shared/recipe.ts's "Repeat groups" section for the full
// rationale.
//
// Everything here is a thin composition over the existing resolvers
// (resolveOne/resolveChain, threaded with an optional `root`) — no new
// resolution logic, just a different starting point.

import { deepQuerySelectorAll } from '../dom/deep-query.js';
import { resolveOne, resolveChain, type Resolved } from './resolve.js';
import { findByLabel } from './by-label.js';
import { findByRole } from './by-role.js';
import type { RowScope } from '../../../../shared/widget-strategies.js';

// Every element CURRENTLY matching a row-container locator, in live document
// order — never a frozen count. Falls through fallbacks exactly like a
// normal locator chain when the primary matches nothing.
export function resolveRowContainers(locator: { primary: string; fallbacks?: string[] }): Element[] {
  const primary = resolveAllOne(locator.primary);
  if (primary.length > 0) return primary;
  for (const fallback of locator.fallbacks ?? []) {
    const candidates = resolveAllOne(fallback);
    if (candidates.length > 0) return candidates;
  }
  return [];
}

// The "-All" sibling of resolveOne: every match, not just the first. A
// RepeatGroup's `rowLocator` is expected to be a css:/getByRole: selector in
// practice (a plural, "match N elements" locator is a structural-selector
// question) — getByLabel/getByLabelNth still resolve here (their single
// match wrapped in a 1-element array) so a recipe pointing rowLocator at one
// isn't silently broken, just typically not useful for a genuine N>1 table.
function resolveAllOne(locator: string): Element[] {
  const colon = locator.indexOf(':');
  const strategy = colon === -1 ? '' : locator.slice(0, colon);
  const value = colon === -1 ? locator : locator.slice(colon + 1);

  if (strategy === 'getByLabel') {
    const el = findByLabel(value);
    return el ? [el] : [];
  }
  if (strategy === 'getByLabelNth') return []; // refused inside repeat-group locators by the schema
  if (strategy === 'getByRole') {
    const el = findByRole(value);
    return el ? [el] : [];
  }

  // `css:` is an explicit, documented alternative to a bare selector — strip
  // it before querySelectorAll, which has no notion of it (see the identical
  // fix/comment in resolve.ts's resolveOne).
  const cssValue = strategy === 'css' ? value : locator;
  try {
    return deepQuerySelectorAll(document, cssValue);
  } catch {
    return [];
  }
}

// Resolve ONE locator string scoped to a given row root — the row-relative
// analogue of resolveOne. A thin wrapper: the actual scoping is `resolveOne`
// accepting `root` directly (see resolve.ts).
export function resolveWithin(root: Element, locator: string): Element | null {
  return resolveOne(locator, root);
}

export function resolveChainWithin(root: Element, locator: { primary: string; fallbacks?: string[] }): Resolved | null {
  return resolveChain(locator, root);
}

// How many row containers currently exist for a group — used by
// fillRepeatGroup (widget-strategies.ts) to decide how many times to invoke
// an addRowTrigger before filling.
export function countRowContainers(locator: { primary: string; fallbacks?: string[] }): number {
  return resolveRowContainers(locator).length;
}

// A RowScope (plain, serializable {rowLocator, rowIndex} — see
// shared/widget-strategies.ts's doc comment) resolved to a live root element,
// FRESH, every call. This is the one place a RowScope ever becomes an
// Element — every DOM primitive downstream (rectOf, controlPoint, ...) calls
// this immediately before resolving its own locator within the result,
// never caching it across two calls.
export function resolveRowRoot(scope: RowScope): Element | null {
  return resolveRowContainers(scope.rowLocator)[scope.rowIndex] ?? null;
}
