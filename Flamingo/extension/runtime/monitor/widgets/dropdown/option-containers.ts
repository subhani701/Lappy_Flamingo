import type { OptionContract } from '../../types.js';
import { visibleText } from '../../dom/element-text.js';

// Containers that a real dropdown/autocomplete renders its options inside
// (Radix Select/Combobox, cmdk, popper portals, ARIA listbox). Options may be
// portaled OUTSIDE the dialog, so we can't scope to the active dialog — but we
// MUST NOT search the whole document, or a match can land on the background
// page's own list/table (proven root cause: a Suspects-list cell reading
// "Corporate Offices" got clicked, loading an existing record). So we only look
// INSIDE an open dropdown container.
const OPTION_CONTAINERS =
  '[role="listbox"], [cmdk-list], [data-radix-popper-content-wrapper], [data-radix-select-viewport], [class*="popover"], ' +
  // A floating results panel with no ARIA role (this portal's port/search
  // autocomplete: div.absolute.w-full.bg-background.border-2 holding
  // div.cursor-pointer option rows). It carries a `border-2` — which the app's
  // full-page FlexLayout containers (also absolute + bg-background) do NOT, so
  // this matches only the little results panel. The viewport-size guard below
  // is the real backstop.
  '[class*="absolute"][class*="bg-background"][class*="border-2"]';

// A creatable-combobox "create new" affordance — must never be committed during
// a fill. Matches "+ …", "+ Create X", "Create '<typed>'", "Add new …".
// Conservative on purpose: it does NOT match ordinary options that merely start
// with "Add" (e.g. "Additional cover").
const CREATE_ROW = /^\s*\+|^\s*create\b|^\s*add\s+new\b/i;

// F6: the LEARNED container selector wins when present; the global heuristic
// list is the fallback for widgets never probed.
export function findVisibleOption(value: string, contract?: OptionContract): Element | null {
  const want = value.trim().toLowerCase();
  const prefix = want.slice(0, Math.min(want.length, 6));

  // A dropdown / results panel is a SMALL overlay. Never treat a near-full-viewport
  // element as an option container — the app's FlexLayout page containers are
  // `absolute bg-background` too, and searching inside one is effectively
  // searching the whole page (which clicked a wrong element and closed the
  // modal form).
  const vw = window.innerWidth || 1920;
  const vh = window.innerHeight || 1080;
  const containerSel = contract?.optionContainer || OPTION_CONTAINERS;
  const containers = Array.from(document.querySelectorAll(containerSel)).filter((c) => {
    const el = c as HTMLElement;
    if (el.getClientRects().length === 0) return false;
    const r = el.getBoundingClientRect();
    return !(r.width > vw * 0.9 && r.height > vh * 0.9);
  });
  // Contract container didn't resolve (page changed) → fall back to heuristics once.
  if (containers.length === 0 && contract?.optionContainer) return findVisibleOption(value, undefined);
  if (containers.length === 0) return null; // no dropdown open → never fall back to the page

  const rowSel = contract?.optionRow || '[role="option"], [cmdk-item], [data-value], li, span, div, p';
  const candidates = containers
    .flatMap((c) => Array.from(c.querySelectorAll(rowSel)))
    .filter(
      (e) =>
        (e as HTMLElement).getClientRects().length > 0 &&
        e.tagName !== 'INPUT' &&
        e.tagName !== 'LABEL' &&
        e.tagName !== 'TEXTAREA' &&
        // NEVER commit a "create new entity" affordance. Creatable comboboxes
        // surface a "+ Create '<typed>'" / "Add new …" row when nothing
        // matches; clicking it opens a create-entity MODAL over the form (root
        // cause: "+ Create Job Type Master"). A fill must only ever pick an
        // EXISTING option — so drop these rows before matching. Generic, no
        // portal knowledge: a real option is never prefixed "+" nor labelled
        // "Create/Add new".
        !CREATE_ROW.test(visibleText(e)),
    );

  const text = (e: Element): string => visibleText(e).toLowerCase();
  const leaf = (e: Element): boolean => e.childElementCount === 0;
  const roleOptions = candidates.filter((e) => e.getAttribute('role') === 'option');
  const pools = [roleOptions, candidates]; // prefer real [role=option]s
  for (const pool of pools) {
    const hit =
      pool.find((e) => leaf(e) && text(e) === want) ??
      pool.find((e) => text(e) === want) ??
      pool.find((e) => leaf(e) && text(e).startsWith(want)) ??
      (want.length >= 4 ? pool.find((e) => leaf(e) && text(e).startsWith(prefix)) : undefined);
    if (hit) return hit;
  }
  return null;
}
