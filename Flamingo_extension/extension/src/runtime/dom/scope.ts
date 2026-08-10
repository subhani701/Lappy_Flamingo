import { deepQuerySelectorAll } from './deep-query.js';

// Which root to search, and which elements count as a control, given the
// page's current modal state. Every locator/widget module scopes through
// `activeRoot()` — get this wrong and a resolver can reach into the
// background page behind a modal.

// Anything a value can be written into or that behaves as a form control.
export const CONTROL_SELECTOR =
  'input, select, textarea, [role="combobox"], [role="checkbox"], [role="textbox"], [role="spinbutton"], [contenteditable="true"]';

// When a modal dialog is open, confine ALL resolution to it — the form is a
// modal over a background list page, and searching the whole document would
// resolve (and fill/click) the background's own fields. Falls back to the
// whole document when no dialog is open. Searches inside open shadow roots
// and same-origin iframes too — a design-system dialog can live inside a web
// component's shadow root instead of directly under document.body.
export function activeRoot(): Document | Element {
  // getClientRects (not offsetParent) — modal dialogs are position:fixed, for
  // which offsetParent is always null even when the dialog is fully visible.
  const dialogs = deepQuerySelectorAll(document, '[role="dialog"]').filter(
    (d) => (d as HTMLElement).getClientRects().length > 0,
  );
  return dialogs[dialogs.length - 1] ?? document;
}
