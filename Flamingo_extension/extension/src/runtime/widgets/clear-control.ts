import { resolveOne } from '../locator/resolve.js';
import { announce, setNativeValue } from '../dom/native-value.js';
import { clearContentEditable, isContentEditable } from '../dom/contenteditable.js';

// Clear a text control before trusted typing, so a search query can't be
// appended to leftover text (a fresh combobox is empty, but a re-run or a
// pre-filled field is not). No-op for non-text controls.
export function clearControl(primary: string, root?: Document | Element): boolean {
  const el = resolveOne(primary, root);
  if (!el) return false;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    setNativeValue(el, '');
    announce(el);
  } else if (isContentEditable(el)) {
    clearContentEditable(el);
  }
  return true;
}
