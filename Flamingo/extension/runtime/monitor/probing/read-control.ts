import { resolveOne } from '../locator/resolve.js';
import { visibleText } from '../dom/element-text.js';

// Read a control's committed state for verify: its .value and its visible text.
export function readControl(primary: string): { value: string; text: string } {
  const el = resolveOne(primary);
  if (!el) return { value: '', text: '' };
  const input = el as HTMLInputElement;
  return { value: input.value ?? '', text: visibleText(el) };
}

export interface ControlState {
  found: boolean;
  value: string;
  text: string;
  hiddenValue: string;
  ariaExpanded: string;
  ariaActivedescendant: string;
  selectedOptionText: string;
  checked: boolean;
  ariaChecked: string;
  dataState: string;
}

const EMPTY_STATE: ControlState = {
  found: false,
  value: '',
  text: '',
  hiddenValue: '',
  ariaExpanded: '',
  ariaActivedescendant: '',
  selectedOptionText: '',
  checked: false,
  ariaChecked: '',
  dataState: '',
};

// Rich commit-verification state (design-time diagnostics): everything needed
// to decide whether the PORTAL considers a control selected, not just whether
// we typed into it. Reads the control's own value/text, a nearby hidden
// input's value (many wrapped selects keep the real value there while the
// visible input shows the label), and the ARIA state (expanded /
// activedescendant / the currently aria-selected option). Pure read — no mutation.
export function readControlState(primary: string): ControlState {
  const el = resolveOne(primary);
  if (!el) return EMPTY_STATE;
  const input = el as HTMLInputElement;

  // A hidden input holding the backing value — search the nearest wrapping container.
  let hiddenValue = '';
  let scope: Element | null = el;
  for (let i = 0; i < 4 && scope; i++) {
    const hidden = scope.querySelector('input[type="hidden"]') as HTMLInputElement | null;
    if (hidden && (hidden.value ?? '') !== '') {
      hiddenValue = hidden.value;
      break;
    }
    scope = scope.parentElement;
  }

  const activeId = el.getAttribute('aria-activedescendant') ?? '';
  const selEl = document.querySelector('[role="option"][aria-selected="true"], [role="option"][data-state="checked"]');

  return {
    found: true,
    value: input.value ?? '',
    text: visibleText(el).slice(0, 80),
    hiddenValue,
    ariaExpanded: el.getAttribute('aria-expanded') ?? '',
    ariaActivedescendant: activeId,
    selectedOptionText: selEl ? visibleText(selEl).slice(0, 60) : '',
    // Checkbox/switch committed state — from the element itself or, for
    // wrapper widgets, the nearest role=checkbox/switch ancestor-or-descendant
    // (Radix/aria checkboxes use data-state).
    checked: (() => {
      if (typeof input.checked === 'boolean' && input.type === 'checkbox') return input.checked;
      const box = el.closest('[role="checkbox"],[role="switch"]') ?? el.querySelector('[role="checkbox"],[role="switch"]') ?? el;
      return box.getAttribute('aria-checked') === 'true' || box.getAttribute('data-state') === 'checked';
    })(),
    ariaChecked: (el.closest('[role="checkbox"],[role="switch"]') ?? el).getAttribute('aria-checked') ?? '',
    dataState: (el.closest('[data-state]') ?? el).getAttribute('data-state') ?? '',
  };
}
