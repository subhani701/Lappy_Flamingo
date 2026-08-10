// Resolve a control by its VISIBLE label text.
//
// Tries proper accessibility association first. But this React portal ships
// labels with no `for`, no wrapping `<label>`, and no `aria-labelledby` — so for
// its fields the only anchor the DOM offers is PROXIMITY: the visible <label>
// element, then the nearest control in its enclosing field container.

import { activeRoot } from '../dom/active-root.js';
import { ownText } from '../dom/element-text.js';

// Anything a value can be written into or that behaves as a form control.
const CONTROL_SELECTOR =
  'input, select, textarea, [role="combobox"], [role="checkbox"], [role="textbox"], [role="spinbutton"], [contenteditable="true"]';

export function normalizeLabel(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/\s*\*\s*$/, '').trim();
}

// `root` defaults to the active dialog scope; a repeat-group row/option field
// passes its own row container instead, so "Qty" resolves to THIS row's Qty —
// not the first Qty anywhere in the form (or dialog).
export function findByLabel(labelText: string, root: ParentNode = activeRoot()): Element | null {
  const want = normalizeLabel(labelText);
  const labels = Array.from(root.querySelectorAll('label')).map((el) => ({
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
  // snapshot sometimes merges a neighbour's trailing words into a field's label
  // ("Delivery Shipment Type", "days Preferred Free Time"); the actual <label>
  // is the suffix. Directional and word-bounded, so POL/Category etc. are never
  // affected; longest tail wins to avoid grabbing a short accidental suffix.
  const tail = labels
    .filter(({ text }) => text.length >= 3 && want !== text && want.endsWith(' ' + text))
    .sort((a, b) => b.text.length - a.text.length);
  for (const { el } of tail) {
    const control = controlForLabel(el, root);
    if (control) return control;
  }

  // Pass 3 — aria-label carried on the control itself.
  for (const el of Array.from(root.querySelectorAll(CONTROL_SELECTOR))) {
    if (normalizeLabel(el.getAttribute('aria-label') ?? '') === want) return el;
  }
  return null;
}

// Resolve the control for a matched <label>: proper association, then wrapping,
// then proximity (the only anchor this portal offers).
function controlForLabel(label: Element, root: ParentNode): Element | null {
  const targetId = label.getAttribute('for');
  if (targetId) {
    const target = document.getElementById(targetId);
    if (target && root.contains(target) && target.matches(CONTROL_SELECTOR)) return target;
  }
  const nested = label.querySelector(CONTROL_SELECTOR);
  if (nested) return nested;
  return nearestControl(label);
}

// Walk up a few ancestors from the label, returning the first control in the
// smallest enclosing container. Small hop cap so we can't wander into a
// neighbouring field.
function nearestControl(labelEl: Element): Element | null {
  let scope: Element | null = labelEl.parentElement;
  for (let hops = 0; scope && hops < 4; hops++) {
    const control = scope.querySelector(CONTROL_SELECTOR);
    if (control) return control;
    scope = scope.parentElement;
  }
  return null;
}
