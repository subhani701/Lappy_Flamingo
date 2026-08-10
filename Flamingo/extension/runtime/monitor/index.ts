// The monitor — the run-time filler (design doc §5), pure DOM. No chrome.*, no
// Playwright.
//
// This is the ONE import path for everything outside this folder: the
// extension's content script, the CDP-injected standalone build
// (`../monitor.global.ts`), and — via `window.__voltusMonitor` — the CDP
// dry-run runner. All three drive the SAME code against a real page (§9's "two
// delivery vehicles share the three-plane logic"); this barrel is what makes
// that guarantee enforceable — there is no second way into this module.
//
// See ARCHITECTURE.md in this folder for the full request→submit flow and the
// safety invariants each layer below enforces.

export { fillForm } from './filling/fill-form.js';
export { clearControl } from './filling/clear-control.js';

export { probeRecipe } from './probing/probe-recipe.js';
export { readBack } from './probing/read-back.js';
export { readControl, readControlState } from './probing/read-control.js';

export { submitRecipe } from './submit/submit-recipe.js';
export { submitPoint } from './submit/submit-point.js';

export { checkSuccess } from './verification/check-success.js';

export { optionRect } from './widgets/dropdown/option-rect.js';
export { clickOption } from './widgets/dropdown/click-option.js';
export { selectOptionPoint, readSelectedOption } from './widgets/select-by-click/select-option.js';

export { markBaselineDialogs, dismissStrayDialogs } from './safety/dialog-guard.js';
export { rectOf, controlPoint, focusControl } from './safety/control-point.js';
export { focusedInScope } from './safety/focus-guard.js';

export { syntheticClickAt } from './input/synthetic-click.js';
export { syntheticType, syntheticKey } from './input/synthetic-keyboard.js';

// Exposed under its original public name so the CDP layer can obtain a handle
// to the SAME element a recipe locator names (needed for combobox steps it
// must drive with trusted events) — one resolver shared across both planes.
export { resolveOne as resolve } from './locator/resolve.js';

export type {
  FillableRecipe,
  CheckableRecipe,
  StepResult,
  FillResult,
  SuccessResult,
  LocatorProbe,
  RecipeProbe,
  ReadBack,
  OptionContract,
  DomRect0,
  SubmitProbe,
} from './types.js';
