import { activeRoot } from '../dom/scope.js';
import { setNativeValue, announce } from '../dom/native-value.js';
import { scLabelEl, scLabelText } from './segmented/group-scope.js';

// A single-character entry box (a 6-box verification-code field). The same
// `maxlength="1"` / `autocomplete="one-time-code"` signal capture.ts's
// clustering pass uses — kept here too since the runtime re-resolves the
// group fresh at fill time, never trusting a stale reference from capture.
function isOtpBox(el: Element): boolean {
  return el instanceof HTMLInputElement && (el.getAttribute('maxlength') === '1' || el.autocomplete === 'one-time-code');
}

// The box container that belongs to a group label — the nearest following
// sibling (walking up a few levels) that holds >=3 OTP-shaped boxes. Same
// shape as widgets/segmented/group-scope.ts's scGroupScope, but for input
// boxes instead of clickable tiles — kept separate rather than generalizing
// scGroupScope, so neither one's behavior/tests are put at risk by the other.
function otpBoxScope(labelEl: Element): Element {
  let node: Element | null = labelEl;
  for (let hop = 0; hop < 3 && node; hop++) {
    let sib: Element | null = node.nextElementSibling;
    while (sib) {
      if (Array.from(sib.querySelectorAll('input')).filter(isOtpBox).length >= 3) return sib;
      sib = sib.nextElementSibling;
    }
    node = node.parentElement;
  }
  return labelEl.parentElement ?? labelEl;
}

// The group's boxes, in DOM order (left-to-right, matching how a person
// reads/tabs through them) — an OTP group's locator carries the GROUP's
// label, not any one box, since (like a segmented button-group) there is no
// single control the group's locator can point at.
export function findOtpBoxes(groupPrimary: string, root?: Document | Element): HTMLInputElement[] {
  const labelEl = scLabelEl(root ?? activeRoot(), scLabelText(groupPrimary));
  if (!labelEl) return [];
  const scope = otpBoxScope(labelEl);
  const boxes = Array.from(scope.querySelectorAll('input')).filter(isOtpBox) as HTMLInputElement[];
  // otpBoxScope's own fallback (no sibling scope found >=3 boxes) widens to
  // the label's parent, which is not itself re-checked against that floor —
  // enforce it here too, so a lone unrelated single-character input near an
  // unmatched label is never mistaken for a whole OTP group.
  return boxes.length >= 3 ? boxes : [];
}

// Distribute one character of `value` per box, left to right. Plain
// <input>s, so the already-proven native-setter + announce pair (the same
// primitives every other text-like control in this codebase uses) is exactly
// right here — no new write mechanics needed, unlike contenteditable's.
export function fillOtpGroup(groupPrimary: string, value: string, root?: Document | Element): boolean {
  const boxes = findOtpBoxes(groupPrimary, root);
  if (boxes.length === 0) return false;
  const chars = value.trim().split('');
  boxes.forEach((box, i) => {
    setNativeValue(box, chars[i] ?? '');
    announce(box);
  });
  return true;
}

// The group's current committed value, read back in DOM order — used to
// verify the fill actually stuck (a box that reverted on re-render reads
// back short or with a gap).
export function readOtpGroup(groupPrimary: string, root?: Document | Element): string {
  return findOtpBoxes(groupPrimary, root)
    .map((b) => b.value ?? '')
    .join('');
}
