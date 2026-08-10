import type { Step } from '../../../shared/recipe/recipe.js';
import type { FillResult, StepResult } from './types.js';

// Shared by fill-form.ts and submit-recipe.ts: both report a `halted` outcome
// the same way — a locator/value miss on a REQUIRED step, or a broken submit
// locator, stops the run rather than guessing (§5.1/§6.1's "safe direction").
export function halted(steps: StepResult[], reason: string): FillResult {
  return { ok: false, phase: 'halted', steps, reason };
}

export function displayValue(step: Step, value: unknown): string {
  if (step.action === 'check') return value ? 'Yes' : 'No';
  return String(value);
}
