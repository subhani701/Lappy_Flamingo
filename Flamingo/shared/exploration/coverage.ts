// Coverage & deterministic assembly (Learner v2, P1c/P1d) — LEARNER-V2-DESIGN §7,§11.
//
// The LLM returns only a BINDING (column → control id). Everything here is
// deterministic:
//   - assembleSteps() turns each binding into a recipe step using the control's
//     classifier-decided strategy (action/inputTier/verify) — the model never
//     chose interaction;
//   - computeCoverage() proves every CSV column is accounted for (mapped, pending,
//     or unmatched-with-reason) and gates on a threshold. A silent drop fails.

import type { IdentifiedControl } from '../model/form-model.js';
import type { Step } from '../recipe/recipe.js';
import { isDegenerateLocator } from '../recipe/locator-ladder.js';

export interface Mapping {
  column: string;
  controlId: string;
}
export interface Unmatched {
  column: string;
  reason: string;
}
export interface MappingResult {
  mappings: Mapping[];
  unmatched: Unmatched[];
}

export interface PendingColumn {
  column: string;
  controlId: string;
  widgetClass: string;
  reason: string;
}

// A step that maps a column but whose locator can't reliably target one element
// (F2): the primary is degenerate (a bare role/tag, no name) or it is shared with
// another step. Such a column looks mapped but is NOT buildable — counting it as
// covered is the "100% PASS on an unbuildable draft" bug.
export interface LocatorIssue {
  stepId: string;
  column: string;
  primary: string;
  reason: string;
}

export interface CoverageReport {
  csvColumns: number;
  reachableControls: number;
  mappedColumns: number; // cleanly mapped — EXCLUDES columns with a locator issue
  pending: PendingColumn[];
  unmatched: Unmatched[];
  unmappedControls: { id: string; name: string; widgetClass: string }[];
  locatorIssues: LocatorIssue[]; // F2 — mapped but not reliably buildable
  coveragePct: number; // (cleanly-mapped + pending) / columns
  threshold: number;
  passed: boolean;
  problems: string[];
}

const slug = (s: string): string =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'field';

// Deterministic assembly. Controls whose widget can't yet be encoded as a step
// (file upload, unknown) become `pending` — accounted for, never dropped.
export function assembleSteps(
  mappings: Mapping[],
  controls: IdentifiedControl[],
): { steps: Step[]; pending: PendingColumn[] } {
  const byId = new Map(controls.map((c) => [c.id, c]));
  const steps: Step[] = [];
  const pending: PendingColumn[] = [];
  const usedIds = new Set<string>();
  const openedTriggers = new Set<string>(); // triggers whose activation click is already emitted

  const uniqueId = (base: string): string => {
    let id = base;
    while (usedIds.has(id)) id = `${id}-2`;
    usedIds.add(id);
    return id;
  };

  for (const m of mappings) {
    const c = byId.get(m.controlId);
    if (!c) {
      pending.push({ column: m.column, controlId: m.controlId, widgetClass: 'unknown', reason: `control ${m.controlId} not in model` });
      continue;
    }
    if (!c.strategy.supported) {
      pending.push({ column: m.column, controlId: m.controlId, widgetClass: c.widgetClass, reason: c.strategy.note ?? `${c.widgetClass} not yet drivable` });
      continue;
    }

    // F4b — activation-step injection. This control only exists after a trigger
    // (add-email / a toggle) was activated during exploration; emit the click that
    // re-creates that state ONCE, before the first field that needs it, so the
    // run-time monitor doesn't try to fill a control that isn't on the page yet.
    const act = c.activation;
    if (act?.triggerLocator && !openedTriggers.has(act.control)) {
      openedTriggers.add(act.control);
      steps.push({
        id: uniqueId(slug('open-' + act.control)),
        locator: { primary: act.triggerLocator, fallbacks: [] },
        action: 'click',
        idempotent: false, // re-clicking add-row adds another row / a toggle flips — never auto-heal
        required: false,
        inputTier: 'native',
      } as Step);
    }

    steps.push({
      id: uniqueId(slug(c.accessibleName || m.column)),
      bindsTo: m.column,
      locator: { primary: c.locator, fallbacks: c.locatorFallbacks ?? [] },
      action: c.strategy.action,
      idempotent: true,
      required: act ? false : true, // conditional fields are relaxed; the human confirms at ratify
      inputTier: c.strategy.inputTier,
      ...(c.strategy.strategy ? { strategy: c.strategy.strategy } : {}),
      ...(c.strategy.verify ? { verify: c.strategy.verify } : {}),
      ...(c.widgetContract ? { widgetContract: c.widgetContract } : {}), // F6
    } as Step);
  }
  return { steps, pending };
}

// The coverage gate. Every column must be mapped, pending, or unmatched — a
// column in none of those is a SILENT DROP and fails the build outright.
export function computeCoverage(
  columns: string[],
  controls: IdentifiedControl[],
  result: MappingResult,
  steps: Step[],
  pending: PendingColumn[],
  threshold = 0.95,
): CoverageReport {
  const mappedCols = new Set(steps.map((s) => s.bindsTo).filter((b): b is string => Boolean(b)));
  // Columns are still ACCOUNTED even if their step has a locator issue (they are in
  // `steps`) — so they never read as a SILENT DROP; they just don't count as clean.
  const accounted = new Set<string>([...mappedCols, ...pending.map((p) => p.column), ...result.unmatched.map((u) => u.column)]);

  const problems: string[] = [];
  for (const col of columns) {
    if (!accounted.has(col)) problems.push(`column "${col}" is neither mapped, pending, nor unmatched — SILENT DROP`);
  }

  // F2 — locator quality: a mapped column whose step can't reliably target one
  // element (degenerate or duplicate primary) is NOT cleanly covered. Kept in its
  // own `locatorIssues` list (NOT folded into `problems`, which is reserved for
  // silent drops) — but it still fails the gate below.
  const locatorIssues = findLocatorIssues(steps);
  const badColumns = new Set(locatorIssues.map((i) => i.column).filter(Boolean));
  const cleanMapped = new Set([...mappedCols].filter((c) => !badColumns.has(c)));

  const usedIds = new Set(result.mappings.map((m) => m.controlId));
  const unmappedControls = controls
    .filter((c) => !usedIds.has(c.id))
    .map((c) => ({ id: c.id, name: c.accessibleName, widgetClass: c.widgetClass }));

  const coveragePct = columns.length ? (cleanMapped.size + pending.length) / columns.length : 1;
  const passed = problems.length === 0 && locatorIssues.length === 0 && coveragePct >= threshold;

  return {
    csvColumns: columns.length,
    reachableControls: controls.length,
    mappedColumns: cleanMapped.size,
    pending,
    unmatched: result.unmatched,
    unmappedControls,
    locatorIssues,
    coveragePct,
    threshold,
    passed,
    problems,
  };
}

// F2 — the locator quality check, standalone so it is unit-testable and can be
// reused by ratify. A step is flagged when its primary locator is degenerate (a
// bare role/tag with no name) or is shared by another step (two steps resolving
// to the same element is always a bug — POL/POD both matching one placeholder).
export function findLocatorIssues(steps: Step[]): LocatorIssue[] {
  const primaryCount = new Map<string, number>();
  for (const s of steps) primaryCount.set(s.locator.primary, (primaryCount.get(s.locator.primary) ?? 0) + 1);

  const issues: LocatorIssue[] = [];
  for (const s of steps) {
    const reasons: string[] = [];
    if (isDegenerateLocator(s.locator.primary)) reasons.push('degenerate locator');
    if ((primaryCount.get(s.locator.primary) ?? 0) > 1) reasons.push('duplicate locator');
    if (reasons.length > 0) issues.push({ stepId: s.id, column: s.bindsTo ?? '', primary: s.locator.primary, reason: reasons.join(' + ') });
  }
  return issues;
}
