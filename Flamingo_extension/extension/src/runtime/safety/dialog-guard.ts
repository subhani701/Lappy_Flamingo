import { activeRoot } from '../dom/scope.js';
import { deepQuerySelector, deepQuerySelectorAll } from '../dom/deep-query.js';
import { resolveOne } from '../locator/resolve.js';
import { synthClickElement } from '../input/synthetic-click.js';
import { OPTION_CONTAINERS } from '../widgets/dropdown/option-panels.js';

// Dismiss any stray OPEN dropdown/popover that a prior interaction left
// behind, so it can't occlude the form and make every following field "not
// found" (the tip/add cascade: a mis-driven trigger opened the environment
// dropdown and stuck). SAFE by construction: it clicks a neutral,
// non-interactive point INSIDE the active modal (its heading, or a top
// corner) — a click-INSIDE closes a click-outside dropdown but never closes
// the modal itself. NEVER presses Escape (that would close the modal form).
// Returns true if an overlay looked open and was dismissed.
export function dismissOverlays(): boolean {
  const vw = window.innerWidth || 1920;
  const vh = window.innerHeight || 1080;
  const open = deepQuerySelectorAll(document, OPTION_CONTAINERS).some((c) => {
    const el = c as HTMLElement;
    if (el.getClientRects().length === 0) return false;
    const r = el.getBoundingClientRect();
    return !(r.width > vw * 0.9 && r.height > vh * 0.9); // a real dropdown, not the page shell
  });
  if (!open) return false;
  const root = activeRoot();
  const rootEl = root instanceof Document ? root.body : (root as HTMLElement);
  // A safe neutral target: the modal's heading, else a point just inside its top edge.
  const heading = deepQuerySelectorAll(rootEl, 'h1,h2,h3,[role="heading"]')[0] as HTMLElement | undefined;
  const target = heading ?? rootEl;
  const r = target.getBoundingClientRect();
  const x = r.left + Math.min(r.width / 2, 40);
  const y = r.top + Math.min(r.height / 2, 12);
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y }));
  }
  return true;
}

// Count visible modal dialogs. The dry-run records a baseline; if a step
// opens a NEW one (a "+ Create …" creation form), the count rises and it is closed.
export function dialogCount(): number {
  return deepQuerySelectorAll(document, '[role="dialog"]').filter((d) => (d as HTMLElement).getClientRects().length > 0).length;
}

// Close a STRAY dialog (a "+ Create …" creation form a mis-pick opened) by
// clicking its Cancel/Close/Back control. CRITICAL SAFETY: it must never
// close the form we are filling. `protectSelector` is the form's
// readySelector; the dialog that CONTAINS that element is the form and is
// never touched — only a different, newer dialog is closed. If the only open
// dialog is the form itself, this is a no-op.
export function closeStrayDialog(protectSelector?: string): boolean {
  const dialogs = deepQuerySelectorAll(document, '[role="dialog"]').filter((d) => (d as HTMLElement).getClientRects().length > 0);
  if (dialogs.length === 0) return false;
  const formEl = protectSelector ? resolveOne(protectSelector) : null;
  // Candidate stray dialogs = every visible dialog that does NOT contain the
  // form's ready element (and isn't that element's own dialog).
  const stray = dialogs.filter((d) => !(formEl && (d.contains(formEl) || d === formEl)));
  if (stray.length === 0) return false; // only the form is open → never close it
  const top = stray[stray.length - 1]!; // newest stray dialog
  const t = (e: Element): string => (e.textContent ?? '').replace(/\s+/g, ' ').trim();
  const btns = deepQuerySelectorAll(top, 'button').filter((b) => (b as HTMLElement).getClientRects().length > 0);
  const cancel = btns.find((b) => /^(cancel|close|discard|back|dismiss|✕|×|x)$/i.test(t(b)));
  if (cancel) {
    synthClickElement(cancel);
    return true;
  }
  const icon = deepQuerySelector(top, '[aria-label*="close" i], [aria-label*="cancel" i], [aria-label*="dismiss" i]');
  if (icon) {
    synthClickElement(icon);
    return true;
  }
  return false;
}
