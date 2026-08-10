import { pointerInit } from './event-inits.js';

// Two click primitives exist because they answer different questions:
//  - syntheticClickAt: "click whatever is at this VIEWPORT POINT" — used where
//    a guard (safety/control-point.ts) has already confirmed the point lands on
//    the intended control, mirroring exactly what the trusted CDP transport does
//    at the same coordinates.
//  - synthClickElement: "click this ELEMENT, whatever the layout" — used when
//    we already hold a reference to the right element (a resolved dropdown
//    option, an activation button) and coordinates would just be an extra,
//    unnecessary way to get it wrong.
// Both fire the full pointer+mouse sequence — a bare `.click()` is often
// ignored by React/Radix buttons that listen for pointerdown/mousedown.

const FOCUSABLE =
  'input, textarea, select, button, [tabindex], [contenteditable="true"], [role="combobox"], [role="textbox"]';

// A real click fires BOTH the pointer event and its legacy mouse twin, and
// libraries are split over which they listen for — so we fire both.
function firePointer(target: Element, type: string, x: number, y: number, buttons: number): void {
  const init = pointerInit(x, y, buttons);
  target.dispatchEvent(typeof PointerEvent === 'function' ? new PointerEvent(type, init) : new MouseEvent(type, init));
}

function fireMouse(target: Element, type: string, x: number, y: number, buttons: number): void {
  target.dispatchEvent(new MouseEvent(type, pointerInit(x, y, buttons)));
}

// Click at a viewport point, on whatever element is actually there — the SAME
// coordinates the trusted transport would use, so the two tiers are directly
// comparable and the caller's guard (controlPoint) applies identically.
export function syntheticClickAt(x: number, y: number): boolean {
  const hit = document.elementFromPoint(x, y);
  if (!hit) return false;

  firePointer(hit, 'pointerover', x, y, 0);
  firePointer(hit, 'pointerenter', x, y, 0);
  fireMouse(hit, 'mouseover', x, y, 0);
  fireMouse(hit, 'mousemove', x, y, 0);
  firePointer(hit, 'pointermove', x, y, 0);
  firePointer(hit, 'pointerdown', x, y, 1);
  fireMouse(hit, 'mousedown', x, y, 1);

  // A real mousedown moves focus — to the control, not to an inner <span>.
  const focusable = (hit.closest(FOCUSABLE) ?? hit) as HTMLElement;
  focusable.focus?.();

  firePointer(hit, 'pointerup', x, y, 0);
  fireMouse(hit, 'mouseup', x, y, 0);
  fireMouse(hit, 'click', x, y, 0);
  return true;
}

// Synthetic click on a specific element — shared by option-picking (a resolved
// dropdown option) and activation clicks (add-row / conditional-section
// triggers). Race-free: no coordinates to go stale between measuring and clicking.
export function synthClickElement(element: Element): void {
  (element as HTMLElement).scrollIntoView({ block: 'nearest', inline: 'nearest' });
  for (const type of ['pointerover', 'pointerenter', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
    element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
  }
  (element as HTMLElement).click();
}
