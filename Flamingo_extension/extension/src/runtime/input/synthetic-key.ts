// One named key (Enter / Tab / Escape / …) on the focused control — the
// `dom`/`native` input tier's keyboard primitive (§9.1). A content script can
// never produce isTrusted:true events; this is the most faithful thing it can
// do: a complete, correctly-shaped key event carrying the deprecated but still
// widely-branched-on `keyCode`/`which`, so widgets that check either still see
// a normal key press.

// Shared with synthetic-type.ts, which fires this same shape per character
// while typing — one keyboard-event builder for both call sites.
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
  return { key, code, keyCode, which: keyCode, bubbles: true, cancelable: true, composed: true };
}

// `keypress` is legacy but some autocompletes still commit on it, so Enter
// fires it too — matching what a real Enter keystroke would dispatch.
export function syntheticKey(key: string): boolean {
  const el = (document.activeElement ?? document.body) as HTMLElement;
  const init = keyInit(key);
  const proceed = el.dispatchEvent(new KeyboardEvent('keydown', init));
  if (proceed && key === 'Enter') el.dispatchEvent(new KeyboardEvent('keypress', init));
  el.dispatchEvent(new KeyboardEvent('keyup', init));
  return true;
}
