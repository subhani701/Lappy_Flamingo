// The synthetic pointer/mouse primitives — the `dom`/`native` input tier's
// click half (§9.1). A content script can never produce isTrusted:true
// events; these dispatch the same complete event sequence, at the same
// viewport points, that a trusted transport would use, carrying the
// properties real widgets actually inspect (button:0 / ctrlKey:false for
// Radix, pointerId / pointerType / isPrimary for pointer-based menus).

const FOCUSABLE =
  'input, textarea, select, button, [tabindex], [contenteditable="true"], [role="combobox"], [role="textbox"]';

function pointerInit(x: number, y: number, buttons: number): PointerEventInit {
  return {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: window,
    detail: 1,
    clientX: x,
    clientY: y,
    screenX: x,
    screenY: y,
    // Radix's onPointerDown ignores anything that isn't a plain primary click.
    button: 0,
    buttons,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
    width: 1,
    height: 1,
    pressure: buttons > 0 ? 0.5 : 0,
  };
}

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

// Synthetic click on a KNOWN element via the full pointer/mouse sequence —
// React/Radix buttons often ignore a bare .click(). Shared by option-picking,
// activation clicks (add-row / conditional-section triggers), and stray-dialog
// dismissal — anywhere the caller already has the target element (no
// elementFromPoint hit-test needed, unlike syntheticClickAt).
export function synthClickElement(el: Element): void {
  (el as HTMLElement).scrollIntoView({ block: 'nearest', inline: 'nearest' });
  for (const type of ['pointerover', 'pointerenter', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
  }
  (el as HTMLElement).click();
}
