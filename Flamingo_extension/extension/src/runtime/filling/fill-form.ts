import { resolveChain, resolveOne } from '../locator/resolve.js';
import { synthClickElement } from '../input/synthetic-click.js';
import { halted, displayValue, type FillableRecipe, type FillResult, type StepResult } from '../types.js';
import { applyStep } from './apply-step.js';

// Fill every in-page step of a recipe. NEVER submits — submit is always an
// explicit, separate call (submit-recipe.ts), made only after every field
// (incl. CDP-driven widgets) is filled and verified. This is what keeps a
// half-filled form from being sent.
export function fillForm(
  recipe: FillableRecipe,
  record: Record<string, unknown>,
  opts: { dryRun: boolean },
): FillResult {
  // readySelector "proves the form loaded" — don't type into a page that is
  // still assembling itself.
  if (!resolveOne(recipe.readySelector)) {
    return halted([], `the booking form is not on this page (looked for ${recipe.readySelector})`);
  }

  const steps: StepResult[] = [];

  for (const step of recipe.steps) {
    // Text fields (fill), server-backed autocompletes (combobox), and
    // multi-value controls (select-many) are driven by the CDP/synthetic
    // layer with per-widget interaction, not a direct value-set. On React
    // portals, a synthetic .value set isn't registered by the framework (it
    // reverts on re-render, and an autocomplete-backed field ignores it
    // entirely) — only trusted keystrokes/widget interaction commit. So all
    // three are deferred here; the runner/operator handle them (background.ts's
    // valueSteps loop, via shared/widget-strategies.ts).
    if (step.action === 'combobox' || step.action === 'fill' || step.action === 'select-many') {
      steps.push({ id: step.id, action: step.action, ok: false, note: 'deferred to trusted (CDP) layer' });
      continue;
    }

    const found = resolveChain(step.locator);
    if (!found) {
      // A required step whose locator chain fully misses would invoke the
      // healer (not built yet), so we halt — the safe direction. A dry-run,
      // which never submits, instead records the miss and keeps going so the
      // developer sees every field's result in one pass.
      steps.push({ id: step.id, action: step.action, ok: false, note: 'field not found' });
      if (step.required && !opts.dryRun) return halted(steps, `required step "${step.id}" could not be located`);
      continue;
    }

    // A click presses a control (expand a section, add a row) and writes no
    // value. Uses the full synthetic pointer sequence — a bare .click() is
    // often ignored by React/Radix buttons (the add-email/add-phone
    // activation triggers).
    if (step.action === 'click') {
      synthClickElement(found.element);
      steps.push({ id: step.id, action: step.action, ok: true, drift: found.usedFallback });
      continue;
    }

    // An activation step carries a FIXED value (activateWith) to re-create a
    // conditional state; a normal step reads the record. Activation wins.
    const value = step.activateWith ?? (step.bindsTo === undefined ? undefined : record[step.bindsTo]);
    if (value === undefined) {
      steps.push({ id: step.id, action: step.action, ok: false, note: `no data field "${step.bindsTo ?? '?'}"` });
      if (step.required && !opts.dryRun) return halted(steps, `required step "${step.id}" has no value`);
      continue;
    }

    if (!applyStep(found.element, step, value)) {
      steps.push({ id: step.id, action: step.action, ok: false, note: 'value rejected' });
      if (step.required && !opts.dryRun) return halted(steps, `required step "${step.id}" could not be applied`);
      continue;
    }

    steps.push({
      id: step.id,
      action: step.action,
      ok: true,
      value: displayValue(step, value),
      // Resolving on a fallback still works, but signals the portal moved.
      drift: found.usedFallback,
    });
  }

  return { ok: steps.every((s) => s.ok), phase: 'filled', steps };
}
