// The result/probe/contract shapes this runtime passes across its own public
// API and back to its callers (content.ts, background.ts, the CDP dry-run
// runner). Kept together deliberately — these are small, tightly related
// "what happened" / "what's there" records, not independent domain concepts;
// one file per type here would be fragmentation for its own sake.

import type { Recipe, Step } from '../../../shared/recipe/recipe.js';

// A full Recipe and a DraftRecipe both satisfy these — the monitor only needs
// the parts it acts on. (DraftRecipe has readySelector/steps/submit; a full
// Recipe additionally has successCheck.)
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

// One locator's resolution, read-only (design doc §4.1 step 4 dry-run, §7.3 Layer 3).
export interface LocatorProbe {
  id: string; // the step id, or 'submit'
  action?: Step['action'];
  target: string; // the primary locator we tried to resolve
  resolved: boolean;
  matched?: string; // a short description of the element it landed on
  usedFallback?: boolean;
}

export interface RecipeProbe {
  ready: boolean;
  readySelector: string;
  steps: LocatorProbe[];
  submit: LocatorProbe;
}

// Read back what a field ACTUALLY holds — used by dry-run after letting the
// framework settle, to catch a value that was set but did not persist.
export interface ReadBack {
  id: string;
  found: boolean;
  value: string;
}

export interface DomRect0 {
  x: number;
  y: number;
  width: number;
  height: number;
}

// F6 — the LEARNED widget contract (subset the run-time needs): a stable
// optionContainer/optionRow selector pair. Deliberately narrower than the
// recipe's own `WidgetContract` type (shared/recipe/recipe.ts) — this DOM layer
// has no business knowing about the recipe schema, only the two selectors it
// acts on. When present it is tried FIRST; the global heuristics are the fallback.
export interface OptionContract {
  optionContainer: string;
  optionRow?: string;
}

// The submit button's actionability, computed with Playwright's exact checks
// (see submit/submit-point.ts). `null` means the locator itself is gone (→
// HALT); `{ready:false,reason}` means found-but-not-yet-actionable (→ keep
// waiting).
export type SubmitProbe = { ready: true; x: number; y: number } | { ready: false; reason: string } | null;
