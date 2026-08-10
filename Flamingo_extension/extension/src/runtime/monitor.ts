// The monitor — the run-time filler, pure DOM. No chrome.*, no Playwright.
//
// This file is the STABLE PUBLIC BARREL: every name below is re-exported
// unchanged from before this module was split into `dom/`, `locator/`,
// `filling/`, `submit/`, `verify/`, `widgets/`, `safety/` and `input/`. Two
// things depend on that stability, so nothing here should be renamed lightly:
//   - `content.ts` (the extension) and `monitor.global.ts` import this exact
//     set of names.
//   - `monitor.global.ts` exposes them on `window.__voltusMonitor`, which
//     `runner/src/trusted-input.ts` calls via `page.evaluate` — a contract
//     the compiler cannot check across the two packages.
//
// There is no AI here and no knowledge of any portal. It follows a recipe.
// See `ARCHITECTURE.md` in this folder for how a recipe becomes DOM actions.

import { rectOf as _rectOf, type DomRect0 } from './dom/rect.js';
import { controlPoint as _controlPoint, focusControl as _focusControl } from './dom/actionability.js';
import { syntheticClickAt as _syntheticClickAt } from './input/synthetic-click.js';
import { selectOptionPoint as _selectOptionPoint, selectAnyOptionPoint as _selectAnyOptionPoint, readSelectedOption as _readSelectedOption } from './widgets/segmented/select-option-point.js';
import { setNativeMultiSelect as _setNativeMultiSelect } from './widgets/native-multi-select.js';
import { fillOtpGroup as _fillOtpGroup, readOtpGroup as _readOtpGroup } from './widgets/otp-group.js';
import { clearControl as _clearControl } from './widgets/clear-control.js';
import { readControl as _readControl, focusedInScope as _focusedInScope } from './widgets/read-control.js';
import { resolveRowRoot, countRowContainers as _countRowContainers } from './locator/scoped-resolve.js';
import type { RowScope } from '../../../shared/widget-strategies.js';

export type { FillableRecipe, CheckableRecipe, StepResult, FillResult, SuccessResult } from './types.js';

export { fillForm } from './filling/fill-form.js';
export { probeRecipe } from './filling/probe-recipe.js';
export type { LocatorProbe, RecipeProbe } from './filling/probe-recipe.js';
export { readBack } from './filling/read-back.js';
export type { ReadBack } from './filling/read-back.js';

export { submitRecipe } from './submit/submit-recipe.js';

export { checkSuccess } from './verify/check-success.js';

export { resolve } from './locator/resolve.js';

export type { DomRect0 };

export { optionRect } from './widgets/dropdown/find-option.js';
export type { OptionContract } from './widgets/dropdown/find-option.js';
export { clickOption, pickFirstOption } from './widgets/dropdown/commit-option.js';

export { submitPoint } from './dom/actionability.js';
export type { SubmitProbe } from './dom/actionability.js';

// Every wrapper below takes an optional trailing `scope: RowScope` — a
// RepeatGroup field's row identity, threaded down from shared/widget-strategies.ts's
// DomBridge. Resolved to a live root element FRESH on every call
// (resolveRowRoot never caches — see scoped-resolve.ts) and handed to the
// underlying dom/widgets primitive, which already accepts an optional
// `root: Document | Element` (the same widening every locator resolver
// received for this feature). Omitted, a call resolves against the whole
// active dialog/document exactly as it always has.
function rowRoot(scope?: RowScope): Element | undefined {
  return scope ? (resolveRowRoot(scope) ?? undefined) : undefined;
}

export function rectOf(primary: string, scope?: RowScope): DomRect0 | null {
  return _rectOf(primary, rowRoot(scope));
}

export function controlPoint(primary: string, scope?: RowScope): { x: number; y: number } | null {
  return _controlPoint(primary, rowRoot(scope));
}

export function focusControl(primary: string, scope?: RowScope): boolean {
  return _focusControl(primary, rowRoot(scope));
}

// A thin composition, not new DOM logic: resolve-then-click is the single
// most repeated two-message idiom in the learn orchestrator's apply/revert
// loops (F3 exploration, G3 structural exploration) — one content-script
// round trip here instead of two separate `controlPoint` + `syntheticClickAt`
// messages. Returns false (never throws) when the locator doesn't resolve to
// a safely-clickable point, exactly as the two-message sequence already did.
export function clickLocator(primary: string): boolean {
  const point = _controlPoint(primary);
  if (!point) return false;
  return _syntheticClickAt(point.x, point.y);
}

export function selectOptionPoint(primary: string, value: string, scope?: RowScope): { x: number; y: number } | null {
  return _selectOptionPoint(primary, value, rowRoot(scope));
}

export function readSelectedOption(primary: string, scope?: RowScope): { value: string; text: string } {
  return _readSelectedOption(primary, rowRoot(scope));
}

// Fallback for a select-by-click step whose value matches no real option —
// see select-option-point.ts's selectAnyOptionPoint for the rationale.
export function selectAnyOptionPoint(primary: string, scope?: RowScope): { x: number; y: number } | null {
  return _selectAnyOptionPoint(primary, rowRoot(scope));
}

export { setNativeSelect } from './widgets/native-select.js';

export function setNativeMultiSelect(primary: string, values: string[], scope?: RowScope): boolean {
  return _setNativeMultiSelect(primary, values, rowRoot(scope));
}

export function fillOtpGroup(primary: string, value: string, scope?: RowScope): boolean {
  return _fillOtpGroup(primary, value, rowRoot(scope));
}

export function readOtpGroup(primary: string, scope?: RowScope): string {
  return _readOtpGroup(primary, rowRoot(scope));
}

export function clearControl(primary: string, scope?: RowScope): boolean {
  return _clearControl(primary, rowRoot(scope));
}

export function readControl(primary: string, scope?: RowScope): { value: string; text: string } {
  return _readControl(primary, rowRoot(scope));
}

export function focusedInScope(scope?: RowScope): boolean {
  return _focusedInScope(rowRoot(scope));
}

// How many row containers currently match a RepeatGroup's rowLocator, live —
// see DomBridge's countRowContainers (shared/widget-strategies.ts).
export function countRowContainers(rowLocator: { primary: string; fallbacks?: string[] }): number {
  return _countRowContainers(rowLocator);
}

export { dismissOverlays, dialogCount, closeStrayDialog } from './safety/dialog-guard.js';

export { syntheticClickAt } from './input/synthetic-click.js';
export { syntheticType } from './input/synthetic-type.js';
export { syntheticKey } from './input/synthetic-key.js';
