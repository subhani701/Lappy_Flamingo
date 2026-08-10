import { setNativeValue, announce } from '../dom/native-value.js';

// Clear then set through the native setter, so framework value-tracking
// (React/Vue/Angular) registers the change (`setNativeValue` alone updates the
// DOM but not a patched instance setter). "Clear then set" rather than just
// "set" keeps a re-run idempotent — a stale value from a previous attempt can't
// linger and get concatenated with the new one.
export function applyFill(element: Element, value: string): boolean {
  setNativeValue(element, '');
  setNativeValue(element, value);
  announce(element);
  return true;
}
