// The one place raw DOM text gets turned into a comparable string. Every layer
// above this (label matching, option matching, dialog close-button detection,
// read-back reporting) used to inline its own
// `(x.textContent ?? '').replace(/\s+/g, ' ').trim()` — eleven copies of the same
// idiom, and two slightly different reimplementations of "this element's own
// text, ignoring child elements" (`ownText` vs `scOwnText`). Centralizing it here
// means a portal's whitespace quirks get handled once, not eleven times.

// Collapse runs of whitespace (newlines, tabs, repeated spaces from nested
// markup) to a single space and trim the ends — the shape every text
// comparison in this runtime wants.
export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

// An element's visible text, ready to compare against a label or option value.
export function visibleText(element: Element): string {
  return collapseWhitespace(element.textContent ?? '');
}

// An element's OWN text — its direct text-node children only, not descendants'.
// Needed because a label/option element's meaningful text is often mixed with a
// nested icon or badge whose text would otherwise leak in via `textContent`.
// Deliberately NOT collapsed/trimmed here: callers normalize to their own needs
// (label matching lowercases, option matching doesn't).
export function ownText(element: Element): string {
  let text = '';
  for (const node of Array.from(element.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) text += node.textContent ?? '';
  }
  return text;
}
