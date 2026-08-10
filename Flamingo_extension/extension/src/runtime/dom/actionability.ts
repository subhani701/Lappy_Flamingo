import { resolveOne } from '../locator/resolve.js';

// A SAFE click point for a control: its centre, but only if elementFromPoint
// confirms that point actually lands on the control (or a descendant).
// Returns null otherwise — so a trusted coordinate click can NEVER hit a
// nearby button (e.g. Submit) when a rect is stale or the control is
// covered/off-screen. This is the guard that makes "a dry-run can't click
// Save" structural, not hopeful.
export function controlPoint(primary: string, root?: Document | Element): { x: number; y: number } | null {
  const el = resolveOne(primary, root);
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

// The submit button's clickable point — computed with Playwright's exact
// "actionability" checks so the operator clicks Save the same way a
// Playwright `locator.click()` would: only once the element is attached,
// VISIBLE, STABLE (box unchanged across two animation frames — not
// mid-transition), ENABLED (no disabled/aria-disabled), and RECEIVES EVENTS
// (hit-test lands on it). The operator polls this and clicks only when
// `ready`. `null` means the locator is gone (→ HALT); `{ready:false,reason}`
// means found-but-not-yet-actionable (→ keep waiting). Async because the
// stability check spans two frames.
export type SubmitProbe = { ready: true; x: number; y: number } | { ready: false; reason: string } | null;

const nextFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));

export async function submitPoint(primary: string): Promise<SubmitProbe> {
  const el = resolveOne(primary);
  if (!el) return null; // not attached / locator gone → caller HALTS
  const disabled = (): boolean =>
    (el as HTMLButtonElement).disabled === true ||
    el.getAttribute('aria-disabled') === 'true' ||
    el.hasAttribute('disabled');

  // ENABLED (before the frames — cheap early-out while Save is greyed).
  if (disabled()) return { ready: false, reason: 'disabled' };

  (el as HTMLElement).scrollIntoView({ block: 'center', inline: 'center' });

  // STABLE — Playwright waits until the bounding box is identical across two
  // consecutive animation frames, i.e. the element is not still animating in.
  const before = el.getBoundingClientRect();
  await nextFrame();
  await nextFrame();
  const r = el.getBoundingClientRect();
  const stable =
    Math.abs(before.x - r.x) < 1 && Math.abs(before.y - r.y) < 1 &&
    Math.abs(before.width - r.width) < 1 && Math.abs(before.height - r.height) < 1;
  if (!stable) return { ready: false, reason: 'animating' };

  // VISIBLE.
  if (r.width === 0 || r.height === 0) return { ready: false, reason: 'not visible' };
  // ENABLED again — state may have changed across the frames.
  if (disabled()) return { ready: false, reason: 'disabled' };

  // RECEIVES EVENTS — the click point must resolve to this element or a child.
  const x = r.x + r.width / 2;
  const y = r.y + r.height / 2;
  const hit = document.elementFromPoint(x, y);
  if (hit && (hit === el || el.contains(hit) || hit.contains(el))) return { ready: true, x, y };
  return { ready: false, reason: 'covered' };
}

// Resolve a control and move keyboard focus to it — the submit Enter-fallback:
// when a click doesn't commit, focus the button and press Enter.
export function focusControl(primary: string, root?: Document | Element): boolean {
  const el = resolveOne(primary, root) as HTMLElement | null;
  if (!el) return false;
  el.scrollIntoView({ block: 'center', inline: 'center' });
  el.focus?.();
  return document.activeElement === el || el.contains(document.activeElement);
}
