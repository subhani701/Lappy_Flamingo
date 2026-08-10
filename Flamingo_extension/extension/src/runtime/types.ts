import type { Recipe, Step } from '../../../shared/recipe.js';

// Both a full recipe and a draft recipe satisfy these — the monitor only
// needs the parts it acts on. (DraftRecipe has readySelector/steps/submit; a
// full Recipe additionally has successCheck.)
export type FillableRecipe = Pick<Recipe, 'readySelector' | 'steps' | 'submit'>;
export type CheckableRecipe = Pick<Recipe, 'successCheck'>;

export interface StepResult {
  id: string;
  action: Step['action'];
  ok: boolean;
  value?: string;
  note?: string;
  drift?: boolean;
}

export interface FillResult {
  ok: boolean;
  phase: 'filled' | 'submitted' | 'halted';
  steps: StepResult[];
  reason?: string;
}

export type SuccessResult =
  | { ok: true; phase: 'confirmed'; confirmation: string }
  | { ok: false; phase: 'failed' | 'unknown'; reason: string };

// A halted fill/submit — the safe outcome whenever a required step or the
// submit locator can't be resolved/applied. Shared by fill-form.ts and
// submit-recipe.ts, which is why it lives with the result type it builds
// rather than inside either of them.
export function halted(steps: StepResult[], reason: string): FillResult {
  return { ok: false, phase: 'halted', steps, reason };
}

export function displayValue(step: Step, value: unknown): string {
  if (step.action === 'check') return value ? 'Yes' : 'No';
  return String(value);
}
