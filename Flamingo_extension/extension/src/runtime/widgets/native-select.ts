import { resolveOne } from '../locator/resolve.js';
import { announce, setNativeValue } from '../dom/native-value.js';

// Drive a native <select> to a value during design-time exploration (open a
// branch, then revert). Matches an option by value or visible text; returns
// false if the element isn't a native select or has no such option (so
// exploration can skip it).
export function setNativeSelect(primary: string, value: string): boolean {
  const el = resolveOne(primary);
  if (!(el instanceof HTMLSelectElement) || el.options.length === 0) return false;
  const opt = Array.from(el.options).find(
    (o) => o.value === value || o.text.trim() === value || o.text.trim().toLowerCase() === value.trim().toLowerCase(),
  );
  if (!opt) return false;
  setNativeValue(el, opt.value);
  announce(el);
  return true;
}
