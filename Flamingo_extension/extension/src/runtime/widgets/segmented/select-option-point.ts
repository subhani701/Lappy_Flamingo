import { activeRoot } from '../../dom/scope.js';
import { scLabelEl, scGroupScope, scLabelText } from './group-scope.js';
import { scOptionCandidates, scOptionMatches, scText, scIsActive } from './option-match.js';

function area(el: Element): number {
  const r = el.getBoundingClientRect();
  return r.width * r.height;
}

// The guarded click point for the tile matching `value`, scoped to the ONE
// group this locator's label names — so clicking "Import" can never land on
// an "Import Clearance" tile in a different group.
export function selectOptionPoint(primary: string, value: string, root?: Document | Element): { x: number; y: number } | null {
  const labelEl = scLabelEl(root ?? activeRoot(), scLabelText(primary));
  if (!labelEl) return null;
  const scope = scGroupScope(labelEl);
  // Within THIS group only. Prefer the largest matching element (the tile,
  // not its inner span) for a reliable click target.
  const matches = scOptionCandidates(scope).filter((el) => scOptionMatches(scText(el), value));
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

// Fallback guarded click point when the intended value matches no real
// option (an AI-guessed dry-run value, or drift since the recipe was learned)
// — mirrors the combobox strategy's pickFirstOption: pick a REAL option this
// group actually offers rather than fail outright, so a select-by-click step
// can still commit to something genuine instead of leaving the field unset.
export function selectAnyOptionPoint(primary: string, root?: Document | Element): { x: number; y: number } | null {
  const labelEl = scLabelEl(root ?? activeRoot(), scLabelText(primary));
  if (!labelEl) return null;
  const scope = scGroupScope(labelEl);
  const candidates = scOptionCandidates(scope).filter((el) => !scIsActive(el));
  const pool = candidates.length > 0 ? candidates : scOptionCandidates(scope);
  if (pool.length === 0) return null;
  const el = pool.sort((a, b) => area(b) - area(a))[0]!;
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  const x = r.x + r.width / 2;
  const y = r.y + r.height / 2;
  const hit = document.elementFromPoint(x, y);
  if (hit && (hit === el || el.contains(hit) || hit.contains(el))) return { x, y };
  return null;
}

// The active option WITHIN this group's container (read-back verify).
export function readSelectedOption(primary: string, root?: Document | Element): { value: string; text: string } {
  const labelEl = scLabelEl(root ?? activeRoot(), scLabelText(primary));
  if (!labelEl) return { value: '', text: '' };
  const scope = scGroupScope(labelEl);
  const active = scOptionCandidates(scope).find(scIsActive);
  const t = active ? scText(active) : '';
  return { value: t, text: t };
}
