// Search across shadow DOM and same-origin iframe boundaries — every other
// selector-based lookup in this codebase (capture, locator resolution,
// dropdown-option search, dialog detection) runs against these instead of
// the plain DOM methods, so a control living inside a web component's
// shadow root or an embedded same-origin iframe is no longer invisible to
// the rest of the system.
//
// This is a pure breadth change, not a syntax change: `getByLabel:X` and
// bare CSS selectors mean exactly what they meant before — they're just
// tried against more roots than `document.querySelectorAll` alone would
// reach. No existing recipe needs to change.
//
// A CLOSED shadow root (`element.shadowRoot` is `null` from outside — that
// opacity is the entire point of closed mode) is permanently out of reach, by
// browser design, no exception. Skipped silently rather than treated as an
// error, the same "best effort" posture as the rest of dom/.
//
// A CROSS-ORIGIN iframe (`iframe.contentDocument` is `null` — the same-origin
// policy) is out of reach from THIS FILE specifically — reaching in from
// outside the origin via page JS is genuinely blocked — but it is NOT a
// permanent limit for the extension as a whole: manifest.json declares
// `all_frames: true`, so Chrome injects a SEPARATE instance of this same
// content script directly inside a cross-origin iframe's own origin (not
// reaching across the boundary — the browser itself puts the script there),
// giving it native access to that frame's document. Closing this gap for
// real needs a frame-to-frame messaging bridge (each frame's capture reports
// to the background by its own frameId) plus frame-aware locator resolution
// at run-time (a Step would need an optional frame-target, re-resolved by
// iframe src/name pattern on every replay, the same discipline RowScope
// already uses for RepeatGroup rows) — not attempted here without live
// evidence that a real target actually has a cross-origin iframe worth
// reaching (see runner/src/sap-recon.ts, which now reports this).

type SearchRoot = Document | Element | ShadowRoot;

// Every open shadow root and reachable same-origin iframe document nested
// anywhere under `root`, found via one `'*'` walk (cheap relative to the
// selector-specific queries run against each root afterward).
function nestedRoots(root: SearchRoot): SearchRoot[] {
  const out: SearchRoot[] = [];
  for (const el of Array.from(root.querySelectorAll('*'))) {
    const shadow = el.shadowRoot;
    if (shadow) {
      out.push(shadow);
      out.push(...nestedRoots(shadow));
    }
    // HTMLFrameElement (old-style <frame> inside a <frameset>, still used by
    // some legacy SAP GUI-for-HTML transactions) exposes the identical
    // `.contentDocument` accessor as HTMLIFrameElement but is a distinct DOM
    // interface that does not inherit from it — both need the same check.
    if (el instanceof HTMLIFrameElement || el instanceof HTMLFrameElement) {
      let doc: Document | null = null;
      try {
        doc = el.contentDocument;
      } catch {
        doc = null; // cross-origin — accessing it at all can throw in some engines
      }
      if (doc) {
        out.push(doc);
        out.push(...nestedRoots(doc));
      }
    }
  }
  return out;
}

export function deepQuerySelectorAll(root: SearchRoot, selector: string): Element[] {
  const roots = [root, ...nestedRoots(root)];
  const seen = new Set<Element>();
  const out: Element[] = [];
  for (const r of roots) {
    for (const el of Array.from(r.querySelectorAll(selector))) {
      if (seen.has(el)) continue;
      seen.add(el);
      out.push(el);
    }
  }
  return out;
}

export function deepQuerySelector(root: SearchRoot, selector: string): Element | null {
  // Depth-first would be cheaper on average, but breadth-first over the same
  // `roots` list `deepQuerySelectorAll` builds keeps this file's behavior
  // (and its tests) predictable and consistent between the "all" and "one"
  // variants — the first root that has ANY match wins, same document-then-
  // shadow-then-iframe priority as the all-variant's result order.
  const roots = [root, ...nestedRoots(root)];
  for (const r of roots) {
    const hit = r.querySelector(selector);
    if (hit) return hit;
  }
  return null;
}
