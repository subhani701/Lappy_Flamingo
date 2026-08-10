import type { DomRect0 } from '../types.js';
import { resolveOne } from '../locator/resolve.js';
import { rectOfEl } from '../dom/element-rect.js';

// The viewport rect of the element a locator resolves to (scrolled into view).
export function rectOf(primary: string): DomRect0 | null {
  const el = resolveOne(primary);
  return el ? rectOfEl(el) : null;
}

// A SAFE click point for a control: its centre, but only if elementFromPoint
// confirms that point actually lands on the control (or a descendant). Returns
// null otherwise — so a trusted or synthetic coordinate click can NEVER hit a
// nearby button (e.g. Submit) when a rect is stale or the control is
// covered/off-screen. This is the guard that makes "a dry-run can't click
// Save" structural, not hopeful — it is NOT optional hardening.
export function controlPoint(primary: string): { x: number; y: number } | null {
  const el = resolveOne(primary);
  if (!el) return null;
  (el as HTMLElement).scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return null;
  const x = r.x + r.width / 2;
  const y = r.y + r.height / 2;
  const hit = document.elementFromPoint(x, y);
  if (hit && (hit === el || el.contains(hit) || hit.contains(el))) return { x, y };
  return null;
}

// Resolve a control and move keyboard focus to it — the submit Enter-fallback:
// when a click doesn't commit, focus the button and press Enter (the
// coordinate-free path).
export function focusControl(primary: string): boolean {
  const el = resolveOne(primary) as HTMLElement | null;
  if (!el) return false;
  el.scrollIntoView({ block: 'center', inline: 'center' });
  el.focus?.();
  return document.activeElement === el || el.contains(document.activeElement);
}
