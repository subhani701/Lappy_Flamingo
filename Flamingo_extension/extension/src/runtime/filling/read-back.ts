import { resolveChain } from '../locator/resolve.js';
import type { FillableRecipe } from '../types.js';

export interface ReadBack {
  id: string;
  found: boolean;
  value: string;
}

// Read back what each field ACTUALLY holds now — used by dry-run after
// letting the framework settle, to catch values that were set but did not
// persist (a custom widget that cleared its own text, a control that
// reverted on re-render). Reporting a fill that did not stick as success
// would be worse than useless.
export function readBack(recipe: FillableRecipe): ReadBack[] {
  return recipe.steps.map((step) => {
    const found = resolveChain(step.locator);
    if (!found) return { id: step.id, found: false, value: '' };
    const el = found.element;

    if (step.action === 'check') {
      // Same three valid ARIA toggle shapes applyStep writes — read back
      // whichever state attribute this control actually uses.
      const checked =
        el instanceof HTMLInputElement && el.type === 'checkbox'
          ? el.checked
          : el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-pressed') === 'true';
      return { id: step.id, found: true, value: checked ? 'Yes' : 'No' };
    }
    if (step.action === 'select' && el instanceof HTMLSelectElement && el.options.length > 0) {
      return { id: step.id, found: true, value: (el.options[el.selectedIndex]?.text ?? '').trim() };
    }
    // Prefer the control's value; a button-style dropdown has no value, so
    // fall back to its visible text (the selected label lives there).
    const input = el as HTMLInputElement;
    const value = input.value ? input.value : (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    return { id: step.id, found: true, value };
  });
}
