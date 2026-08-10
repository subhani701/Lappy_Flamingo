import { activeRoot, CONTROL_SELECTOR } from '../dom/scope.js';
import { deepQuerySelector, deepQuerySelectorAll } from '../dom/deep-query.js';

export function normalizeLabel(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/\s*\*\s*$/, '').trim();
}

export function ownText(el: Element): string {
  let text = '';
  for (const node of Array.from(el.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) text += node.textContent ?? '';
  }
  return text;
}

// Walk up a few ancestors from the label, returning the first control in the
// smallest enclosing container. Small hop cap so we can't wander into a
// neighbouring field.
export function nearestControl(labelEl: Element): Element | null {
  let scope: Element | null = labelEl.parentElement;
  for (let hops = 0; scope && hops < 4; hops++) {
    // Deep — a design-system wrapper (e.g. <ds-input>) commonly renders its
    // real <input> inside its own shadow root, one boundary below where the
    // label visibly sits.
    const control = deepQuerySelector(scope, CONTROL_SELECTOR);
    if (control) return control;
    scope = scope.parentElement;
  }
  return null;
}

// Resolve the control for a matched <label>: proper association, then
// wrapping, then proximity (the only anchor this portal offers). `scope`
// bounds the `for=id` association check — for a row-scoped lookup (a
// RepeatGroup field) this must be the ROW root, not the whole active dialog,
// so a `for=id` pointing at a similarly-shaped control in a DIFFERENT row
// can't be mistaken for a match.
export function controlForLabel(label: Element, scope: Document | Element = activeRoot()): Element | null {
  const targetId = label.getAttribute('for');
  if (targetId) {
    const target = document.getElementById(targetId);
    if (target && scope.contains(target) && target.matches(CONTROL_SELECTOR)) return target;
  }
  const nested = deepQuerySelector(label, CONTROL_SELECTOR);
  if (nested) return nested;
  return nearestControl(label);
}

// Resolve a control by its VISIBLE label text. Tries proper accessibility
// association first (the ideal); when the page provides none — as this React
// portal does: a <label> with no `for`, no wrapping, no aria — it falls back
// to PROXIMITY: the visible <label>, then the nearest control in its field
// container. Proximity is the only anchor the DOM offers here (inspection
// showed every field's control sits 1–3 hops from its label, with no
// id/name/for).
//
// `root` defaults to the active dialog/document; a row-scoped caller
// (RepeatGroup field resolution, see locator/scoped-resolve.ts) passes a
// specific row element instead, so the search — and the `for=id` bounds
// check above — never wanders outside that one row.
export function findByLabel(labelText: string, root: Document | Element = activeRoot()): Element | null {
  const want = normalizeLabel(labelText);
  const labels = deepQuerySelectorAll(root, 'label').map((el) => ({
    el,
    text: normalizeLabel(ownText(el)) || normalizeLabel(el.textContent ?? ''),
  }));

  // Pass 1 — exact label text. Handles the well-behaved fields.
  for (const { el, text } of labels) {
    if (text !== want) continue;
    const control = controlForLabel(el, root);
    if (control) return control;
  }

  // Pass 2 — the real label is the TAIL of a noisy wanted text. The aria
  // snapshot sometimes merges a neighbour's trailing words into a field's
  // label ("Delivery Shipment Type", "days Preferred Free Time"); the actual
  // <label> is the suffix. Directional and word-bounded, so POL/Category etc.
  // are never affected; longest tail wins to avoid grabbing a short
  // accidental suffix.
  const tail = labels
    .filter(({ text }) => text.length >= 3 && want !== text && want.endsWith(' ' + text))
    .sort((a, b) => b.text.length - a.text.length);
  for (const { el } of tail) {
    const control = controlForLabel(el, root);
    if (control) return control;
  }

  // Pass 3 — aria-label carried on the control itself.
  for (const el of deepQuerySelectorAll(root, CONTROL_SELECTOR)) {
    if (normalizeLabel(el.getAttribute('aria-label') ?? '') === want) return el;
  }
  return null;
}

// Positional label resolution for REPEATED fields (getByLabelNth:<label>|<k>)
// — the k-th (1-based) control whose label matches, in document/capture
// order. This is how "Accounting 1..4", or the same field in an AR and an AP
// section, stay distinct at run time despite sharing one on-page label.
export function findByLabelNth(spec: string): Element | null {
  const bar = spec.lastIndexOf('|');
  if (bar === -1) return findByLabel(spec);
  const want = normalizeLabel(spec.slice(0, bar));
  const k = Number(spec.slice(bar + 1));
  if (!Number.isFinite(k) || k < 1) return findByLabel(want);
  const root = activeRoot();
  const seen: Element[] = [];
  const add = (el: Element | null): void => {
    if (el && !seen.includes(el)) seen.push(el);
  };
  // Same candidate sources as findByLabel (exact label, then control-borne
  // aria), collected in document order so the k-th is stable across runs.
  for (const label of deepQuerySelectorAll(root, 'label')) {
    const text = normalizeLabel(ownText(label)) || normalizeLabel(label.textContent ?? '');
    if (text === want) add(controlForLabel(label));
  }
  for (const el of deepQuerySelectorAll(root, CONTROL_SELECTOR)) {
    if (normalizeLabel(el.getAttribute('aria-label') ?? '') === want) add(el);
  }
  return seen[k - 1] ?? null;
}
