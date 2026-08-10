import { ownText, visibleText } from '../../dom/element-text.js';
import { normalizeToken } from './matching.js';

// The group's own label element — the DOM anchor for a segmented button-group
// / option-tile field (Incoterms, Mode of Shipment, Direction, Enquiry Type),
// found by walking every element and keeping the SHORTEST text match so a
// short label ("Mode") doesn't lose to a longer element that merely contains it.
export function findGroupLabel(root: Document | Element, label: string): Element | null {
  const want = normalizeToken(label);
  let best: Element | null = null;
  let bestLength = Infinity;
  for (const el of Array.from(root.querySelectorAll('*'))) {
    if (el.querySelector('input,select,textarea,button')) continue; // not a plain label
    const own = normalizeToken(ownText(el)).replace(/\*/g, '').trim();
    if (own && (own === want || own.startsWith(want)) && own.length < bestLength) {
      best = el;
      bestLength = own.length;
    }
  }
  return best;
}

// Candidate option elements within a scope: short, visibly clickable leaves.
// Excludes anything wrapping a real form control (that's a different field's
// widget nested nearby, not an option of THIS group).
export function optionCandidates(root: Document | Element): Element[] {
  const out: Element[] = [];
  for (const el of Array.from(root.querySelectorAll('button, [role="option"], [role="radio"], span, div, p, li'))) {
    if (el.querySelector('input,select,textarea,[role="checkbox"],[role="radio"]')) continue;
    if (el.getClientRects().length === 0) continue;
    const text = visibleText(el);
    if (!text || text.length > 40) continue;
    if (el.tagName.toLowerCase() !== 'button' && getComputedStyle(el as HTMLElement).cursor !== 'pointer') continue;
    out.push(el);
  }
  return out;
}

// The option container that belongs to a group label: the nearest following
// sibling (walking up a few levels) that holds >=2 option candidates. Scoping
// to THIS container is what stops one group reading another group's
// options/active state.
export function groupScope(labelElement: Element): Element {
  let node: Element | null = labelElement;
  for (let hop = 0; hop < 3 && node; hop++) {
    let sibling: Element | null = node.nextElementSibling;
    while (sibling) {
      if (optionCandidates(sibling).length >= 2) return sibling;
      sibling = sibling.nextElementSibling;
    }
    node = node.parentElement;
  }
  return labelElement.parentElement ?? labelElement;
}
