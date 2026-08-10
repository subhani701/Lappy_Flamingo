// Set a control's value through the prototype's native setter, so frameworks
// that patch the instance's value property (React) still observe the change.
// Assigning `.value` directly updates the DOM but not React's shadow value, so
// it gets reverted on the next render — only the native setter's write is seen
// by the framework's own value tracking.
//
// Shared by every writer of a control's value: the plain fill/select/check
// applier, the design-time <select> explorer, the pre-type clear, and the
// character-by-character synthetic typer.
export function setNativeValue(element: Element, value: string): void {
  // Only input/textarea/select have a native `value` setter; calling one on
  // any other element (e.g. a button-based dropdown) throws "Illegal invocation".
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
  else (element as HTMLInputElement).value = value; // custom control — best effort, no throw
}

// Tell the page a human interacted. Setting .value/.checked from code signals
// nothing; a React/Angular/Vue page listens for events. No visual change.
export function announce(element: Element): void {
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}
