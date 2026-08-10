import { resolveOne } from '../locator/resolve.js';

export interface DomRect0 {
  x: number;
  y: number;
  width: number;
  height: number;
}

// The input transport (Playwright CDP in dry-run, synthetic page events in
// the operator) dispatches at viewport COORDINATES, so every rect is scrolled
// into view first — the same rect a person reading the page would see.
export function rectOfEl(el: Element): DomRect0 {
  (el as HTMLElement).scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
}

// The viewport rect of the element a locator resolves to (scrolled into view).
export function rectOf(primary: string, root?: Document | Element): DomRect0 | null {
  const el = resolveOne(primary, root);
  return el ? rectOfEl(el) : null;
}
