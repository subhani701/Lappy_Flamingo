// Text normalization and match/active-state predicates for segmented
// button-groups / option tiles (Incoterms, Mode of Shipment, Direction,
// Enquiry Type) — a one-of-N where the value is chosen by CLICKING the option
// whose label matches, not by typing or a native listbox. Native
// `<input type="radio">` groups are driven through this SAME machinery (they
// are a one-of-N chosen by clicking too) — the only difference is where an
// option's visible text lives: a button/tile carries its own text, a radio
// input is a void element whose text lives in its ASSOCIATED <label>.

export function scNorm(s: string): string {
  return (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

const isRadioInput = (el: Element): el is HTMLInputElement => el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'radio';

// A native radio's visible name: the WHATWG-standard label association
// (`label[for=id]`, or the radio wrapped inside a `<label>`), falling back to
// nearby text when the page associates a label only by proximity (no `for`,
// no wrapping) — the same tolerant fallback ladder capture.ts's own
// accName()/proximityLabel() use for exactly this reason.
function radioLabelText(el: HTMLInputElement): string {
  const id = el.id;
  if (id) {
    const byFor = document.querySelector(`label[for="${CSS.escape(id)}"]`);
    if (byFor) return scOwnTextOrAll(byFor);
  }
  const wrapping = el.closest('label');
  if (wrapping) return scOwnTextOrAll(wrapping);
  // Proximity: the next sibling text/element usually IS the visible label
  // for a flat `<input type=radio> Label text` pattern with no <label> at
  // all; fall back to the previous sibling for the reverse order.
  const next = el.nextSibling;
  if (next) {
    const t = (next.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (t) return t;
  }
  const prev = el.previousSibling;
  if (prev) {
    const t = (prev.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (t) return t;
  }
  return '';
}

// A <label>'s own visible text, minus a radio's OWN (empty) contribution —
// `scOwnText` only reads direct text-node children, which would miss a
// wrapping `<label><input/>Male</label>`'s "Male" if it lived in a nested
// element; textContent is the more forgiving choice here since a label
// legitimately wrapping just text nodes plus one input has nothing else to
// accidentally pick up.
function scOwnTextOrAll(el: Element): string {
  const own = scOwnText(el);
  if (own) return own;
  return (el.textContent ?? '').replace(/\s+/g, ' ').trim();
}

export function scTokens(s: string): string[] {
  return scNorm(s).split(/[^a-z0-9]+/).filter(Boolean);
}

export function scText(el: Element): string {
  // A radio <input> is a void element — its own textContent is always empty;
  // its visible name lives in its associated <label> (see radioLabelText).
  if (isRadioInput(el)) return radioLabelText(el);
  return (el.textContent ?? '').replace(/\s+/g, ' ').trim();
}

export function scOwnText(el: Element): string {
  let t = '';
  el.childNodes.forEach((n) => { if (n.nodeType === 3) t += n.textContent ?? ''; });
  return t.replace(/\s+/g, ' ').trim();
}

// An option matches the value when the option's tokens are a PREFIX of the
// value's tokens: "FCA" ↔ "FCA - Free Carrier"; "Sea" ↔ "Sea". Prevents "Sea"
// from matching the "SEALEAD" service.
export function scOptionMatches(optText: string, value: string): boolean {
  const o = scNorm(optText);
  if (!o) return false;
  if (o === scNorm(value)) return true;
  const ot = scTokens(optText);
  const vt = scTokens(value);
  return ot.length > 0 && ot.every((t, i) => vt[i] === t);
}

export function scOptionCandidates(root: Document | Element): Element[] {
  const out: Element[] = [];
  // Native radios first, and returned as THEMSELVES (the input, not its
  // label) — matched and clicked as the input directly. They're exempt from
  // the generic candidate loop's "wrapper containing a field is not an
  // option" exclusion below, since here the input IS the option, and from
  // its cursor-pointer requirement, since a vanilla unstyled native radio is
  // unambiguously clickable regardless of its CSS cursor styling (unlike a
  // bare <div>, whose only clickability signal IS that styling).
  for (const el of Array.from(root.querySelectorAll('input[type="radio"]'))) {
    if (el.getClientRects().length === 0) continue;
    out.push(el);
  }
  for (const el of Array.from(root.querySelectorAll('button, [role="option"], [role="radio"], span, div, p, li'))) {
    if (el.querySelector('input,select,textarea,[role="checkbox"],[role="radio"]')) continue;
    if (el.getClientRects().length === 0) continue;
    const t = scText(el);
    if (!t || t.length > 40) continue;
    if (el.tagName.toLowerCase() !== 'button' && getComputedStyle(el as HTMLElement).cursor !== 'pointer') continue;
    out.push(el);
  }
  return out;
}

export function scIsActive(el: Element): boolean {
  if (isRadioInput(el)) return el.checked;
  return (
    el.getAttribute('aria-pressed') === 'true' ||
    el.getAttribute('aria-selected') === 'true' ||
    /(^|[\s-])(active|selected)([\s-]|$)/.test((el as HTMLElement).className || '') ||
    Boolean(el.querySelector('[class*="primary"]:not([class*="muted"])'))
  );
}
