import { setNativeValue } from '../dom/native-value.js';
import { insertContentEditableText, isContentEditable } from '../dom/contenteditable.js';
import { keyInit } from './synthetic-key.js';

// Input types whose value cannot be built up character-by-character — a
// partial like "2023-" or "1" is invalid/out-of-range, so the browser rejects
// each keystroke ("The specified value … cannot be parsed") and the field
// never fills. For these we set the whole value once, exactly like a native
// fill, instead of typing it.
const CONSTRAINED_INPUT = new Set(['number', 'date', 'datetime-local', 'month', 'week', 'time', 'range', 'color']);

// Type into the focused control one character at a time, in the order a
// browser does it: keydown → beforeinput → value through the NATIVE setter
// (so React's value tracker registers the change) → input → keyup. A widget
// that calls preventDefault() on keydown suppresses the character here exactly
// as it would for a real key — fidelity matters more than forcing the value in.
export function syntheticType(text: string): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  const editable = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;

  if (editable && el instanceof HTMLInputElement && CONSTRAINED_INPUT.has(el.type)) {
    setNativeValue(el, text);
    el.dispatchEvent(new InputEvent('input', { data: text, inputType: 'insertFromPaste', bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  // A rich-text surface has no .value setter to bypass (dom/contenteditable.ts's
  // header explains why) and isn't autocomplete-driven, so the whole string
  // commits in one insertion rather than the per-character loop below.
  if (isContentEditable(el)) {
    return insertContentEditableText(el, text);
  }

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
