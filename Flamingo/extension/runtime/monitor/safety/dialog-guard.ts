import { visibleText } from '../dom/element-text.js';

// A fill must survive a control accidentally opening a modal OVER the form (a
// mis-clicked "+ Create X", or a picker that opens a dialog) — otherwise every
// later field reads as "not found" because the modal covers them.
//
// Strategy: (1) MARK the dialogs already open before filling as baseline — if
// the target FORM itself is a modal it gets marked and is NEVER touched; then
// (2) after risky steps, DISMISS any dialog that appeared afterwards
// (Escape → Cancel/Close button → backdrop, in that order) so the remaining
// fields become reachable again. Generic; no portal knowledge.

const DIALOG_SEL = '[role="dialog"], [aria-modal="true"]';
const CLOSE_LABEL = /^\s*(cancel|close|discard|dismiss|back|×|✕|✖|x)\s*$/i;

function visibleDialogs(): HTMLElement[] {
  return (Array.from(document.querySelectorAll(DIALOG_SEL)) as HTMLElement[]).filter((d) => d.getClientRects().length > 0);
}

function stillOpen(element: HTMLElement): boolean {
  return element.isConnected && element.getClientRects().length > 0;
}

function pressEscape(target: EventTarget): void {
  for (const type of ['keydown', 'keyup'] as const) {
    target.dispatchEvent(new KeyboardEvent(type, { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
  }
}

// Tag every currently-open dialog as pre-existing. Call once before a fill run begins.
export function markBaselineDialogs(): number {
  const dialogs = visibleDialogs();
  dialogs.forEach((d) => d.setAttribute('data-rpa-baseline', '1'));
  return dialogs.length;
}

// Close any dialog NOT marked baseline. Returns how many were closed + how many
// stray ones remain.
export function dismissStrayDialogs(): { closed: number; remaining: number } {
  let closed = 0;
  for (const dialog of visibleDialogs()) {
    if (dialog.getAttribute('data-rpa-baseline') === '1') continue; // the form-as-modal — never close it

    pressEscape(dialog);
    pressEscape(document);
    if (!stillOpen(dialog)) {
      closed++;
      continue;
    }

    const closeButton = (Array.from(dialog.querySelectorAll('button, [role="button"], [aria-label]')) as HTMLElement[]).find(
      (b) => CLOSE_LABEL.test(visibleText(b)) || CLOSE_LABEL.test(b.getAttribute('aria-label') ?? ''),
    );
    if (closeButton) closeButton.click();
    if (!stillOpen(dialog)) {
      closed++;
      continue;
    }

    const overlay = document.querySelector(
      '[data-radix-dialog-overlay], [data-state="open"][class*="overlay"], [class*="backdrop"]',
    ) as HTMLElement | null;
    if (overlay) overlay.click();
    if (!stillOpen(dialog)) closed++;
  }
  return { closed, remaining: visibleDialogs().filter((d) => d.getAttribute('data-rpa-baseline') !== '1').length };
}
