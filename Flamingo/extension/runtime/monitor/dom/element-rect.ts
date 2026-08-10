import type { DomRect0 } from '../types.js';

// The viewport rect of an element, after scrolling it into view. Shared by the
// safety/control-point coordinate guard and the dropdown-option rect lookup —
// both transports (trusted CDP and this synthetic tier) click at VIEWPORT
// COORDINATES, so both need the same "where is this on screen right now" read.
export function rectOfEl(element: Element): DomRect0 {
  (element as HTMLElement).scrollIntoView({ block: 'center', inline: 'center' });
  const r = element.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
}
