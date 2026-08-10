import { setNativeValue, announce } from '../dom/native-value.js';

export function applySelect(element: Element, value: string): boolean {
  // A native <select>: match an option by its visible TEXT or its value. Data
  // usually carries the human-readable label ("Indirect") while option values
  // are opaque codes ("2"), so matching value alone wrongly rejects good data.
  if (element instanceof HTMLSelectElement && element.options.length > 0) {
    const option = Array.from(element.options).find(
      (o) => o.value === value || o.text.trim() === value || o.text.trim().toLowerCase() === value.toLowerCase(),
    );
    if (!option) return false; // a value the dropdown doesn't offer is a real miss
    setNativeValue(element, option.value);
    announce(element);
    return true;
  }

  // A combobox backed by a text input (no <option> list): set its text.
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    setNativeValue(element, value);
    if (element.value !== value) return false;
    announce(element);
    return true;
  }

  // A custom dropdown rendered as a button/div can't be value-set — it needs a
  // `combobox` step (trusted open + option click). Report a clean miss.
  return false;
}
