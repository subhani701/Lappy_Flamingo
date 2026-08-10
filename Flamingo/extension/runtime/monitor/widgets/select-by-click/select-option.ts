import { activeRoot } from '../../dom/active-root.js';
import { visibleText } from '../../dom/element-text.js';
import { optionMatches } from './matching.js';
import { findGroupLabel, optionCandidates, groupScope } from './group-scope.js';

// select-by-click: segmented button-groups / option tiles (Incoterms, Mode of
// Shipment, Direction, Enquiry Type) — a one-of-N where the value is chosen by
// CLICKING the option whose label matches, not by typing. Both entry points
// locate the option nearest the group's OWN label first (spatial
// disambiguation, so "Import" hits the Direction tile, not "Import Clearance"
// elsewhere), then work only within that group's scope.

// A recipe locator for this widget points at the group's label
// (`getByLabel:Incoterms` / `getByRole:...[name="Incoterms"]`), not a control —
// there isn't one. Recover the plain label text to search for.
function labelTextFromLocator(primary: string): string {
  return primary.replace(/^getByLabel:/, '').replace(/^getByRole:[a-z]+\[name="?([^"\]]*)"?\]$/i, '$1').trim();
}

function isActiveOption(element: Element): boolean {
  return (
    element.getAttribute('aria-pressed') === 'true' ||
    element.getAttribute('aria-selected') === 'true' ||
    /(^|[\s-])(active|selected)([\s-]|$)/.test((element as HTMLElement).className || '') ||
    Boolean(element.querySelector('[class*="primary"]:not([class*="muted"])'))
  );
}

function area(element: Element): number {
  const r = element.getBoundingClientRect();
  return r.width * r.height;
}

export function selectOptionPoint(primary: string, value: string): { x: number; y: number } | null {
  const labelEl = findGroupLabel(activeRoot(), labelTextFromLocator(primary));
  if (!labelEl) return null;
  const scope = groupScope(labelEl);
  // Within THIS group only. Prefer the largest matching element (the tile, not
  // its inner span) for a reliable click target.
  const matches = optionCandidates(scope).filter((el) => optionMatches(visibleText(el), value));
  if (matches.length === 0) return null;
  const el = matches.sort((a, b) => area(b) - area(a))[0]!;
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  const x = r.x + r.width / 2;
  const y = r.y + r.height / 2;
  const hit = document.elementFromPoint(x, y);
  if (hit && (hit === el || el.contains(hit) || hit.contains(el))) return { x, y };
  return null;
}

// The active option WITHIN this group's container (read-back verify).
export function readSelectedOption(primary: string): { value: string; text: string } {
  const labelEl = findGroupLabel(activeRoot(), labelTextFromLocator(primary));
  if (!labelEl) return { value: '', text: '' };
  const scope = groupScope(labelEl);
  const active = optionCandidates(scope).find(isActiveOption);
  const text = active ? visibleText(active) : '';
  return { value: text, text };
}
