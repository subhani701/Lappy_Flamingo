// The exact event-init shapes the synthetic input tier fires. A content script
// can never produce `isTrusted: true` events — that's a browser guarantee, not
// a gap to engineer around — so the only lever available is fidelity: carry
// every property a real widget actually branches on, not just the obvious ones.

export function keyInit(key: string): KeyboardEventInit {
  const named: Record<string, number> = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46 };
  const single = key.length === 1;
  const keyCode = single ? key.toUpperCase().charCodeAt(0) : (named[key] ?? 0);
  const code = single
    ? /[a-z]/i.test(key)
      ? `Key${key.toUpperCase()}`
      : /[0-9]/.test(key)
        ? `Digit${key}`
        : ''
    : key;
  // keyCode/which are deprecated but still what many widgets branch on.
  return { key, code, keyCode, which: keyCode, bubbles: true, cancelable: true, composed: true };
}

export function pointerInit(x: number, y: number, buttons: number): PointerEventInit {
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
