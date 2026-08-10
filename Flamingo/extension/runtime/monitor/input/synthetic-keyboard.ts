import { keyInit } from './event-inits.js';
import { setNativeValue } from '../dom/native-value.js';

// Type into the focused control one character at a time, in the order a
// browser does it: keydown → beforeinput → value through the NATIVE setter (so
// React's value tracker registers the change) → input → keyup. A widget that
// calls preventDefault() on keydown suppresses the character here exactly as it
// would for a real key — fidelity matters more than forcing the value in.
export function syntheticType(text: string): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  const editable = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;

  for (const ch of text) {
    const init = keyInit(ch);
    const proceed = el.dispatchEvent(new KeyboardEvent('keydown', init));
    if (proceed && editable) {
      const input = el as HTMLInputElement | HTMLTextAreaElement;
      const notCancelled = input.dispatchEvent(
        new InputEvent('beforeinput', { data: ch, inputType: 'insertText', bubbles: true, cancelable: true, composed: true }),
      );
      if (notCancelled) {
        setNativeValue(input, (input.value ?? '') + ch);
        input.dispatchEvent(new InputEvent('input', { data: ch, inputType: 'insertText', bubbles: true, composed: true }));
      }
    }
    el.dispatchEvent(new KeyboardEvent('keyup', init));
  }
  return true;
}

// A named key (Enter / Tab / Escape) on the focused element. `keypress` is
// legacy but some autocompletes still commit on it.
export function syntheticKey(key: string): boolean {
  const el = (document.activeElement ?? document.body) as HTMLElement;
  const init = keyInit(key);
  const proceed = el.dispatchEvent(new KeyboardEvent('keydown', init));
  if (proceed && key === 'Enter') el.dispatchEvent(new KeyboardEvent('keypress', init));
  el.dispatchEvent(new KeyboardEvent('keyup', init));
  return true;
}
