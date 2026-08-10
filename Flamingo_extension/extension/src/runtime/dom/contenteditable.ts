// A contenteditable rich-text surface (Slate, Quill, Draft.js, TipTap,
// Lexical, or a hand-built editor) has no `.value` property at all — its
// content lives in its DOM subtree, edited via the browser's real editing
// commands, not a settable property. Every other text-like control in this
// codebase is driven through dom/native-value.ts's native-setter trick
// (Part 9 of the interview doc, if you're reading this after that) — that
// trick fundamentally does not apply here because there is no setter to
// bypass. This file is the one genuinely different write mechanism in the
// runtime.

export function isContentEditable(el: Element): boolean {
  return el.getAttribute('contenteditable') === 'true';
}

// Insert text at the current caret/selection inside a focused contenteditable.
// `document.execCommand('insertText', …)` — though marked deprecated in the
// spec — is still implemented by every current browser and is what real
// rich-text editors correctly observe: it runs through the browser's native
// editing-command pipeline, so it fires genuine `beforeinput`/`input` events
// and produces the same DOM mutation a real keystroke or paste would. This is
// why it's the primary path, not a shortcut taken for convenience.
//
// The whole string is inserted in one call rather than character-by-character
// (contrast input/synthetic-type.ts's per-character loop for <input>/
// <textarea>): a contenteditable editor is not an autocomplete-style widget
// that needs to observe each intermediate keystroke, and inserting one
// character at a time here risks visible cursor/selection artifacts a real
// editor's own change-tracking may not expect.
export function insertContentEditableText(el: Element, text: string): boolean {
  (el as HTMLElement).focus?.();
  // Focusing a contenteditable does not reliably put the caret anywhere in
  // particular (browsers commonly default to the START, not the end, absent
  // a real prior selection) — pin it to the end explicitly so an insert has
  // a predictable, sane target. In the real fill pipeline this element was
  // just cleared by clearControl/clearContentEditable anyway, so this only
  // matters for direct calls against a non-empty field.
  placeCaretAtEnd(el);
  try {
    if (document.execCommand('insertText', false, text)) return true;
  } catch {
    /* execCommand unavailable or refused — fall through to the manual path */
  }
  return insertViaRange(el, text);
}

function placeCaretAtEnd(el: Element): void {
  const selection = document.getSelection?.();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}

// Fallback when execCommand isn't available: insert a text node at the
// current selection's range (placeCaretAtEnd above already made sure it's
// positioned inside `el`, at the end, before this is ever reached). Then
// announce it the same way a real edit would. Best-effort — matches this
// codebase's "no throw" posture for custom-control writes
// (dom/native-value.ts's own custom-element fallback).
function insertViaRange(el: Element, text: string): boolean {
  const selection = document.getSelection?.();
  const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
  const node = document.createTextNode(text);
  if (range && el.contains(range.startContainer) && el.contains(range.endContainer)) {
    range.deleteContents();
    range.insertNode(node);
    range.setStartAfter(node);
    range.setEndAfter(node);
    selection?.removeAllRanges();
    selection?.addRange(range);
  } else {
    el.appendChild(node);
  }
  el.dispatchEvent(new InputEvent('input', { data: text, inputType: 'insertText', bubbles: true, composed: true }));
  return true;
}

// Clear a contenteditable's content before writing a fresh value — mirrors
// dom/native-value.ts's "clear then set" idempotency (§3.3) for plain
// inputs. There is no framework-patched instance property to fight here (see
// this file's header), so a direct `textContent` write is safe: any
// framework observing this contenteditable does so via input/beforeinput
// events or a MutationObserver, not a value-tracker property — unlike
// `input.value`, nothing needs bypassing.
export function clearContentEditable(el: Element): void {
  (el as HTMLElement).focus?.();
  el.textContent = '';
  el.dispatchEvent(new InputEvent('input', { inputType: 'deleteContentBackward', bubbles: true, composed: true }));
}
