import { resolveOne } from '../locator/resolve.js';
import { announce } from '../dom/native-value.js';

// Drive a native <select multiple> to hold exactly the given set of values —
// used both for the run-time select-many strategy and (like native-select.ts)
// design-time exploration. Sets each <option>.selected directly rather than
// through the native-setter-bypass trick (dom/native-value.ts's setNativeValue):
// React's controlled-multi-select pattern re-derives .selected per option from
// its `value` PROP array on every render, it does not instrument the
// `option.selected` property the way it instruments `input.value` — so there
// is nothing to bypass here. Matches by option value OR visible text, same
// tolerance as setNativeSelect (data usually carries labels, not option codes).
export function setNativeMultiSelect(primary: string, values: string[], root?: Document | Element): boolean {
  const el = resolveOne(primary, root);
  if (!(el instanceof HTMLSelectElement) || !el.multiple || el.options.length === 0) return false;
  const wanted = values.map((v) => v.trim().toLowerCase()).filter(Boolean);
  if (wanted.length === 0) return false;

  let matchedAny = false;
  for (const opt of Array.from(el.options)) {
    const optText = opt.text.trim().toLowerCase();
    const isWanted = wanted.includes(opt.value.toLowerCase()) || wanted.includes(optText);
    opt.selected = isWanted;
    if (isWanted) matchedAny = true;
  }
  if (!matchedAny) return false; // none of the wanted values are real options — a clean miss
  announce(el);
  return true;
}
