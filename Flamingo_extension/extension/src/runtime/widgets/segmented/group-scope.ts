import { scNorm, scOwnText, scOptionCandidates } from './option-match.js';

// The group's label text carried on a segmented step's locator string
// (getByLabel:<label> or getByRole:role[name="<label>"]) — segmented groups
// aren't resolved through the normal locator resolver, since the group has no
// single control; the label text is used to find the group visually instead.
export function scLabelText(primary: string): string {
  return primary.replace(/^getByLabel:/, '').replace(/^getByRole:[a-z]+\[name="?([^"\]]*)"?\]$/i, '$1').trim();
}

// The group's visible label element: the smallest element under `root` whose
// own text equals (or is a prefix of) the wanted label, and that contains no
// form control itself (so it can't accidentally match the field it labels).
export function scLabelEl(root: Document | Element, label: string): Element | null {
  const want = scNorm(label);
  let best: Element | null = null;
  let bestLen = Infinity;
  for (const el of Array.from(root.querySelectorAll('*'))) {
    if (el.querySelector('input,select,textarea,button')) continue;
    const own = scNorm(scOwnText(el)).replace(/\*/g, '').trim();
    if (own && (own === want || own.startsWith(want)) && own.length < bestLen) {
      best = el;
      bestLen = own.length;
    }
  }
  return best;
}

// The option container that belongs to a group label: the nearest following
// sibling (walking up a few levels) that holds >=2 option candidates. Scoping
// to THIS container is what stops one group reading another group's
// options/active state.
export function scGroupScope(labelEl: Element): Element {
  let node: Element | null = labelEl;
  for (let hop = 0; hop < 3 && node; hop++) {
    let sib: Element | null = node.nextElementSibling;
    while (sib) {
      if (scOptionCandidates(sib).length >= 2) return sib;
      sib = sib.nextElementSibling;
    }
    node = node.parentElement;
  }
  return labelEl.parentElement ?? labelEl;
}
