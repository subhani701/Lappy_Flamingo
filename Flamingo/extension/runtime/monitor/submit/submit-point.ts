import type { SubmitProbe } from '../types.js';
import { resolveOne } from '../locator/resolve.js';

const nextFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));

// The submit button's clickable point — computed with Playwright's exact
// "actionability" checks so the operator clicks Save the same way a Playwright
// `locator.click()` would: only once the element is ATTACHED, VISIBLE, STABLE
// (bounding box unchanged across two animation frames — not mid-transition),
// ENABLED (no disabled/aria-disabled), and RECEIVES EVENTS (hit-test lands on
// it). The caller polls this and clicks only when `ready`. Async because the
// stability check spans two frames.
export async function submitPoint(primary: string): Promise<SubmitProbe> {
  const el = resolveOne(primary);
  if (!el) return null; // not attached / locator gone → caller HALTS

  const disabled = (): boolean =>
    (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true' || el.hasAttribute('disabled');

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
    Math.abs(before.x - r.x) < 1 &&
    Math.abs(before.y - r.y) < 1 &&
    Math.abs(before.width - r.width) < 1 &&
    Math.abs(before.height - r.height) < 1;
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
