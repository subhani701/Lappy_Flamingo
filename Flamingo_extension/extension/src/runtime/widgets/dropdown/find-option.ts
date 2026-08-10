import { rectOfEl, type DomRect0 } from '../../dom/rect.js';
import { deepQuerySelectorAll } from '../../dom/deep-query.js';
import { OPTION_CONTAINERS, floatingOptionPanels, isCreatableRow } from './option-panels.js';

// F6 — the LEARNED widget contract (subset the run-time needs). When present
// it is used FIRST; the global heuristics in option-panels.ts are the fallback.
export interface OptionContract {
  optionContainer: string;
  optionRow?: string;
}

// Find one visible option row matching a value inside the open dropdown
// panel(s). Options are often portaled outside the dialog, so this searches
// the whole document but prefers real [role=option]s and leaf elements.
export function findVisibleOption(value: string, contract?: OptionContract): Element | null {
  const want = value.trim().toLowerCase();
  const prefix = want.slice(0, Math.min(want.length, 6));

  // A dropdown / results panel is a SMALL overlay. Never treat a near-full-
  // viewport element as an option container — the app's FlexLayout page
  // containers are `absolute bg-background` too, and searching inside one is
  // effectively searching the whole page (which clicked a wrong element and
  // closed the modal form).
  const vw = window.innerWidth || 1920;
  const vh = window.innerHeight || 1080;
  // F6: the LEARNED container selector wins; the global heuristic list is fallback.
  const containerSel = contract?.optionContainer || OPTION_CONTAINERS;
  let containers = deepQuerySelectorAll(document, containerSel).filter((c) => {
    const el = c as HTMLElement;
    if (el.getClientRects().length === 0) return false;
    const r = el.getBoundingClientRect();
    return !(r.width > vw * 0.9 && r.height > vh * 0.9);
  });
  // Contract container didn't resolve (page changed) → fall back to heuristics once.
  if (containers.length === 0 && contract?.optionContainer) return findVisibleOption(value, undefined);
  // STRUCTURAL FALLBACK — recognise a suggestion panel by shape when neither
  // the contract nor the class heuristics match its markup (the "a suggestion
  // is coming but it's not getting selected" case). Same safety guards apply
  // (never the full-page shell; must contain option rows). Applies at run
  // time too, so a committed recipe can actually drive these unknown-markup
  // dropdowns.
  if (containers.length === 0) containers = floatingOptionPanels();
  if (containers.length === 0) return null; // genuinely no dropdown open

  const rowSel = contract?.optionRow || '[role="option"], [cmdk-item], [data-value], li, span, div, p';
  const cands = containers
    .flatMap((c) => deepQuerySelectorAll(c, rowSel))
    .filter(
      (e) =>
        (e as HTMLElement).getClientRects().length > 0 &&
        e.tagName !== 'INPUT' &&
        e.tagName !== 'LABEL' &&
        e.tagName !== 'TEXTAREA',
    );
  const text = (e: Element): string => (e.textContent ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const leaf = (e: Element): boolean => e.childElementCount === 0;
  // Never resolve to a "+ Add/Create …" action row unless the wanted value IS
  // that create term — clicking it opens another form and derails the fill.
  const wantIsCreate = isCreatableRow(want);
  const ok = (e: Element): boolean => wantIsCreate || !isCreatableRow(text(e));
  const roleOpts = cands.filter((e) => e.getAttribute('role') === 'option' && ok(e));
  const rest = cands.filter(ok);
  const pools = [roleOpts, rest]; // prefer real options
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

// The viewport rect of a visible dropdown option matching `value` — for the
// trusted-input transport, which dispatches at coordinates rather than on an
// element handle.
export function optionRect(value: string, contract?: OptionContract): DomRect0 | null {
  const el = findVisibleOption(value, contract);
  return el ? rectOfEl(el) : null;
}
