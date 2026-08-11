import type { Step } from '../../../../shared/recipe/recipe.js';
import type { FillableRecipe, FillResult, StepResult } from '../types.js';
import { halted, displayValue } from '../fill-result.js';
import { resolveOne, resolveChain } from '../locator/resolve.js';
import { synthClickElement } from '../input/synthetic-click.js';
import { applyFill } from './apply-fill.js';
import { applySelect } from './apply-select.js';
import { applyCheck } from './apply-check.js';
import { fillRepeatGroup } from './fill-repeat-group.js';

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// A click can open a modal / reveal a section that React hasn't mounted yet
// on the very next synchronous line — the sidebar-nav-then-Create-modal
// pattern (real Accounts-module screens: the URL never changes, so the ONLY
// way to reach the form's fields is a scripted click, then a short settle,
// exactly like Playwright's own auto-waiting). Fixed, not a poll: matches the
// same settle convention G3's exploration already uses after a probe click
// (shared/exploration/structural-explorer.ts's `host.wait(600)`).
const CLICK_SETTLE_MS = 600;

// Fill every step this runtime can complete WITHOUT trusted input, and defer
// the rest to the CDP/synthetic widget-strategy layer (shared/runtime/widget-strategies.ts).
//
// This NEVER submits — submit is always a separate, explicit call
// (submit/submit-recipe.ts), made only after every field (including the
// deferred ones) is filled and verified. That separation is what keeps a
// half-filled form from being sent.
export async function fillForm(
  recipe: FillableRecipe,
  record: Record<string, unknown>,
  opts: { dryRun: boolean },
): Promise<FillResult> {
  // readySelector "proves the form loaded" — don't type into a page that is
  // still assembling itself.
  if (!resolveOne(recipe.readySelector)) {
    return halted([], `the booking form is not on this page (looked for ${recipe.readySelector})`);
  }

  const steps: StepResult[] = [];

  for (const step of recipe.steps) {
    // Text fields (fill) and server-backed autocompletes (combobox) are driven
    // by the CDP/synthetic layer with TRUSTED-tier-capable input. On React
    // portals, a synthetic `.value` set isn't registered by the framework (it
    // reverts on re-render, and an autocomplete-backed field ignores it
    // entirely) — only real keystrokes commit. So both are deferred here; the
    // runner/operator handle them afterward. `upload` attaches a file — a
    // content script cannot set a file input for security, so like
    // combobox/fill it is driven by the trusted (CDP) transport.
    if (step.action === 'combobox' || step.action === 'fill' || step.action === 'upload') {
      steps.push({ id: step.id, action: step.action, ok: false, note: 'deferred to trusted (CDP) layer' });
      continue;
    }

    // A repeat-group step fans out into one StepResult per row/option field —
    // see fill-repeat-group.ts for why row addressing is re-resolved live on
    // every operation instead of using a locator/index frozen at the start.
    if (step.action === 'repeat-group') {
      const rowResults = fillRepeatGroup(step, record);
      steps.push(...rowResults);
      if (step.required !== false && !opts.dryRun && rowResults.some((r) => !r.ok)) {
        return halted(steps, `required repeat-group "${step.id}" did not fully fill (see its row results above)`);
      }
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
    // often ignored by React/Radix buttons (the add-email/add-phone activation
    // triggers).
    if (step.action === 'click') {
      synthClickElement(found.element);
      steps.push({ id: step.id, action: step.action, ok: true, drift: found.usedFallback });
      // Give a just-opened modal / just-revealed section a moment to mount
      // before the next step goes looking for fields inside it.
      await wait(CLICK_SETTLE_MS);
      continue;
    }

    const value = step.bindsTo === undefined ? undefined : record[step.bindsTo];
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

// Dispatch to the right native-control writer. `fill` is handled here for
// completeness (mirroring every other action), even though fillForm's loop
// above defers `fill` steps before reaching this point.
function applyStep(element: Element, step: Step, value: unknown): boolean {
  if (step.action === 'fill') return applyFill(element, String(value));
  if (step.action === 'select') return applySelect(element, String(value));
  if (step.action === 'check') return applyCheck(element, Boolean(value));
  return false;
}
