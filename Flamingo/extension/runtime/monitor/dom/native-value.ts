// Writing a value so a framework actually sees it.
//
// React (and Vue/Angular) patch the INSTANCE's `value` property to intercept
// writes for its virtual-DOM diffing. Assigning `element.value = x` hits that
// patched property, so the framework's own tracked value never updates — the
// next render reverts the DOM back to what React thinks it should be. Calling
// the PROTOTYPE's setter bypasses the instance patch and writes the underlying
// DOM property directly, which is what the framework's change-detection
// actually observes.

// Only input/textarea/select expose a native `value` setter; calling one on any
// other element (e.g. a button-based custom dropdown) throws "Illegal
// invocation". Falls back to a plain assignment for those — best effort, no
// throw — since a custom control was never going to accept a value write.
export function setNativeValue(element: Element, value: string): void {
  const proto =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : element instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : element instanceof HTMLInputElement
          ? HTMLInputElement.prototype
          : null;
  const setter = proto ? Object.getOwnPropertyDescriptor(proto, 'value')?.set : undefined;
  if (setter) setter.call(element, value);
  else (element as HTMLInputElement).value = value;
}

// Setting `.value`/`.checked` from code fires no events — a React/Angular/Vue
// page only reacts to `input`/`change`, so without this the framework never
// learns the control changed. No visual change; this just announces the write
// `setNativeValue` (or a direct `.checked =`) already made.
export function announce(element: Element): void {
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}
