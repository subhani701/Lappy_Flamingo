// Scope DOM queries to the open modal, when one is open.
//
// This form is a MODAL over a background list/table page. Proven root cause of
// a real incident: an unscoped query resolved (and filled/clicked) a field
// belonging to the background page's own list, loading the wrong existing
// record. Every locator/widget lookup that could otherwise wander onto the
// background page must go through this.

// getClientRects() (not offsetParent) — modal dialogs are `position:fixed`, for
// which offsetParent is always null even when the dialog is fully visible.
function isVisible(element: Element): boolean {
  return (element as HTMLElement).getClientRects().length > 0;
}

// The innermost open dialog, or the whole document when none is open. When
// dialogs are nested (a picker opened over the form), the LAST one in document
// order is the topmost/active one.
export function activeRoot(): Document | Element {
  const dialogs = Array.from(document.querySelectorAll('[role="dialog"]')).filter(isVisible);
  return dialogs[dialogs.length - 1] ?? document;
}
