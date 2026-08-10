import { deepQuerySelectorAll } from '../../dom/deep-query.js';

// Find the open dropdown/suggestion panel(s) currently on the page — by
// known class heuristics first, then by SHAPE when the markup doesn't match
// any of them. Shared by every dropdown-option lookup (find-option.ts,
// commit-option.ts) and by the modal-safety dialog guard.

// Containers that a real dropdown/autocomplete renders its options inside
// (Radix Select/Combobox, cmdk, popper portals, ARIA listbox). Options may be
// portaled OUTSIDE the dialog, so callers can't scope to activeRoot — but
// this must NOT search the whole document either, or a match can land on the
// background page's own list/table (proven root cause: a Suspects-list cell
// reading "Corporate Offices" got clicked, loading an existing record). So
// this only looks INSIDE an open dropdown container.
export const OPTION_CONTAINERS =
  '[role="listbox"], [cmdk-list], [data-radix-popper-content-wrapper], [data-radix-select-viewport], [class*="popover"], ' +
  // A floating results panel with no ARIA role (this portal's port/search
  // autocomplete: div.absolute.w-full.bg-background.border-2 holding
  // div.cursor-pointer option rows). It carries a `border-2` — which the
  // app's full-page FlexLayout containers (also absolute + bg-background) do
  // NOT, so this matches only the little results panel. A size guard at each
  // call site is the real backstop.
  '[class*="absolute"][class*="bg-background"][class*="border-2"]';

// A dropdown row that is a CREATE/ADD-NEW action (opens another form) rather
// than a selectable value: "+ Create Job Type Master", "Add new…", "Create
// option". Never auto-pick these in a dry-run.
export function isCreatableRow(t: string): boolean {
  const s = t.trim().toLowerCase();
  if (!s) return false;
  // A leading + / ＋ is the near-universal "create/add" affordance ("+ Add New Item").
  if (/^[+＋]/.test(s)) return true;
  return /\b(create|add)\b.*\b(new|item|option|master|record|entry|another)\b/.test(s) || /^(create|add)\b/.test(s);
}

export function isPlaceholderRow(t: string): boolean {
  return t.length === 0 || t.length >= 80 || /^(select|choose|no results?|loading|--)\b/i.test(t);
}

// Find dropdown/suggestion panels by STRUCTURE (not class): visible floating
// overlays (position absolute/fixed) that aren't the full-page shell and hold
// at least one clickable option-like row. Ranked smallest-first (a focused
// list over a broad container). This is the class-agnostic detector that
// recognises suggestion panels in markup the heuristics above don't know —
// the safety guards (visible, not full-page, must contain option rows) keep
// it from ever matching the page behind.
export function floatingOptionPanels(): Element[] {
  const vw = window.innerWidth || 1920;
  const vh = window.innerHeight || 1080;
  const txt = (e: Element): string => (e.textContent ?? '').replace(/\s+/g, ' ').trim();
  const out: Array<{ el: Element; area: number }> = [];
  // '*', not 'body *' — a ShadowRoot has no <body> of its own, so 'body *'
  // would silently match nothing once this walk crosses a shadow boundary;
  // '*' plus the visibility/position/size filters below is equally safe.
  for (const el of deepQuerySelectorAll(document, '*')) {
    const h = el as HTMLElement;
    if (h.getClientRects().length === 0) continue;
    let pos: string;
    try {
      pos = getComputedStyle(h).position;
    } catch {
      continue;
    }
    if (pos !== 'absolute' && pos !== 'fixed') continue;
    const r = h.getBoundingClientRect();
    if (r.width < 40 || r.height < 18) continue; // too small to be a list
    if (r.width > vw * 0.9 && r.height > vh * 0.9) continue; // the page shell — never
    // Must hold clickable option-like rows (role=option / cmdk / cursor:pointer rows).
    const rows = deepQuerySelectorAll(h, '[role="option"], [cmdk-item], [class*="cursor-pointer"], li').filter(
      (e) => (e as HTMLElement).getClientRects().length > 0 && txt(e).length > 0 && txt(e).length < 80,
    );
    if (rows.length === 0) continue;
    out.push({ el: h, area: r.width * r.height });
  }
  // Prefer the smallest qualifying panel (the actual dropdown, not an ancestor).
  return out.sort((a, b) => a.area - b.area).map((o) => o.el);
}

// Pure observation, no side effect: is SOME dropdown/suggestion panel open
// right now, by either the class heuristics or the structural fallback. Used
// by the learner's exploration loop to recognise "this button I just clicked
// opened a real dropdown" — evidence that the clicked element is a combobox
// trigger, discovered by watching what actually happened rather than by
// guessing from its markup up front (see learn/orchestrator.ts's
// `walk()` — the same evidence-over-heuristics rule as everywhere else in
// this codebase's exploration engine).
export function hasOpenOptionPanel(): boolean {
  const vw = window.innerWidth || 1920;
  const vh = window.innerHeight || 1080;
  const sized = deepQuerySelectorAll(document, OPTION_CONTAINERS).some((c) => {
    const el = c as HTMLElement;
    if (el.getClientRects().length === 0) return false;
    const r = el.getBoundingClientRect();
    return !(r.width > vw * 0.9 && r.height > vh * 0.9);
  });
  return sized || floatingOptionPanels().length > 0;
}
