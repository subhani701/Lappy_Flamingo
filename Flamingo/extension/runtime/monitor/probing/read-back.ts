import type { FillableRecipe, ReadBack } from '../types.js';
import { resolveChain } from '../locator/resolve.js';
import { visibleText } from '../dom/element-text.js';

// Read back what each field ACTUALLY holds now — used by dry-run after letting
// the framework settle, to catch values that were set but did not persist (a
// custom widget that cleared its own text, a control that reverted on
// re-render). Reporting a fill that did not stick as success would be worse
// than useless.
export function readBack(recipe: FillableRecipe): ReadBack[] {
  return recipe.steps.map((step) => {
    const found = resolveChain(step.locator);
    if (!found) return { id: step.id, found: false, value: '' };
    const el = found.element;

    if (step.action === 'check') {
      const checked =
        el instanceof HTMLInputElement && el.type === 'checkbox'
          ? el.checked
          : el.getAttribute('aria-checked') === 'true';
      return { id: step.id, found: true, value: checked ? 'Yes' : 'No' };
    }
    if (step.action === 'select' && el instanceof HTMLSelectElement && el.options.length > 0) {
      return { id: step.id, found: true, value: (el.options[el.selectedIndex]?.text ?? '').trim() };
    }
    // Prefer the control's value; a button-style dropdown has no value, so fall
    // back to its visible text (the selected label lives there).
    const input = el as HTMLInputElement;
    const value = input.value ? input.value : visibleText(el);
    return { id: step.id, found: true, value };
  });
}
