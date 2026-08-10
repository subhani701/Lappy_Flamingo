// Coverage & deterministic assembly (Learner v2, P1c/P1d) — LEARNER-V2-DESIGN §7,§11.
//
// The LLM returns only a BINDING (column → control id). Everything here is
// deterministic:
//   - assembleSteps() turns each binding into a recipe step using the control's
//     classifier-decided strategy (action/inputTier/verify) — the model never
//     chose interaction;
//   - computeCoverage() proves every CSV column is accounted for (mapped, pending,
//     or unmatched-with-reason) and gates on a threshold. A silent drop fails.

import { classifyControl, type IdentifiedControl, type RawControl } from './form-model.js';
import type { Step, RepeatGroup, RepeatField } from './recipe.js';
import { isDegenerateLocator } from './locator-ladder.js';

// A structured "why is this field unreachable" reason — distinguishes cases
// that need fundamentally different remediation from a human reviewer, which
// a free-text `reason` string alone does not (a depth-exceeded field, an
// unsupported widget, and a duplicate locator all used to look identical in a
// flat bullet list). Optional and additive: an entry with no `detail` at all
// (e.g. an LLM-declined binding, whose free-text reason we can't reliably
// classify without parsing it) falls into an 'other' bucket in the UI —
// exactly today's behavior, never a regression.
//
// 'ai-binding-declined' and 'row-index-ambiguous' are reserved, not yet
// produced by any call site: the former needs the backend's map-model service
// to return a classifiable reason instead of free text; the latter needs the
// repeat-group row-addressing work to exist first.
//
// 'cross-origin-frame' is reserved the same way: a field the extension
// genuinely SAW inside a cross-origin iframe (messaging/frame-registry.ts's
// capture reach — see its doc comment), but never routed into binding at
// all, since no per-step frame-target routing exists yet at replay time
// (extension/src/learn/orchestrator.ts reports these directly via
// LearnOutcome.crossOriginFields rather than forcing them through
// assembleSteps/computeCoverage's column-centric shape, which assumes a
// mapping attempt that never happened for these). Reserved here so a FUTURE
// pass that does add frame-aware replay has a code ready to promote these
// into genuine pending/coverage entries.
export type UnreachableCode =
  | 'depth-exceeded'
  | 'unsupported-widget'
  | 'duplicate-instance'
  | 'degenerate-locator'
  | 'duplicate-locator'
  | 'no-control-found'
  | 'ai-binding-declined'
  | 'row-index-ambiguous'
  | 'cross-origin-frame';

export interface UnreachableDetail {
  code: UnreachableCode;
}

export interface Mapping {
  column: string;
  controlId: string;
}
export interface Unmatched {
  column: string;
  reason: string;
  detail?: UnreachableDetail;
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
  detail?: UnreachableDetail;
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
  detail?: UnreachableDetail;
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
  const pending: PendingColumn[] = [];
  const usedIds = new Set<string>();
  const openedTriggers = new Set<string>(); // activations already injected as their own step

  const uniqueId = (base: string): string => {
    let id = base;
    while (usedIds.has(id)) id = `${id}-2`;
    usedIds.add(id);
    return id;
  };

  // Which control locators are themselves bound fields. If a reveal's trigger is a
  // bound field (the usual case in self-schema — the "Category" select or a
  // "Hazardous?" checkbox is captured too), we DON'T force a separate activation:
  // the field is filled from the record, which reveals its gated fields naturally.
  // We only inject an activation step when the trigger is NOT a field we fill.
  const boundLocators = new Set<string>();
  for (const m of mappings) {
    const c = byId.get(m.controlId);
    if (c?.strategy.supported) boundLocators.add(c.locator);
  }

  // Build nodes: each field step, plus any injected activation step, remembering
  // which trigger locator a field depends on so we can order revealed-after-trigger.
  interface Node {
    step: Step;
    dependsOn?: string; // trigger locator this step must come AFTER
    ownerLocator?: string; // the locator this step drives (for dependency resolution)
  }
  const nodes: Node[] = [];

  for (const m of mappings) {
    const c = byId.get(m.controlId);
    if (!c) {
      pending.push({ column: m.column, controlId: m.controlId, widgetClass: 'unknown', reason: `control ${m.controlId} not in model`, detail: { code: 'no-control-found' } });
      continue;
    }
    if (!c.strategy.supported) {
      pending.push({ column: m.column, controlId: m.controlId, widgetClass: c.widgetClass, reason: c.strategy.note ?? `${c.widgetClass} not yet drivable`, detail: { code: 'unsupported-widget' } });
      continue;
    }

    // F4b — inject the reveal PATH before this field. For each activation on the
    // path, if its trigger is itself a field we fill (record-driven — the usual
    // case), we don't force it; otherwise we inject a step that re-creates that hop
    // (a click, or a fixed-value set). Each injected hop is ordered after the
    // previous one, and the field after the last — so a branch is entered in order.
    const path = c.activationPath ?? [];
    let prevTriggerLocator: string | undefined;
    for (const act of path) {
      if (!act.triggerLocator) continue;
      const triggerIsBound = boundLocators.has(act.triggerLocator);
      if (!triggerIsBound) {
        const activationKey = `${act.control}::${act.value ?? ''}`;
        if (!openedTriggers.has(activationKey)) {
          openedTriggers.add(activationKey);
          if (act.kind === 'select-value' && act.value && act.triggerAction && act.triggerAction !== 'click' && act.triggerAction !== 'check') {
            const action = act.triggerAction; // 'select-by-click' | 'combobox' | 'select'
            const needsVerify = action === 'combobox' || action === 'select-by-click';
            nodes.push({
              ownerLocator: act.triggerLocator,
              dependsOn: prevTriggerLocator,
              step: {
                id: uniqueId(slug('set-' + act.control)),
                activateWith: act.value,
                locator: { primary: act.triggerLocator, fallbacks: [] },
                action,
                idempotent: false,
                required: false,
                inputTier: 'native',
                ...(needsVerify ? { verify: { readBack: action === 'select-by-click' ? 'text' : 'value', match: 'contains', normalize: 'none' } } : {}),
              } as Step,
            });
          } else {
            nodes.push({
              ownerLocator: act.triggerLocator,
              dependsOn: prevTriggerLocator,
              step: {
                id: uniqueId(slug('open-' + act.control)),
                locator: { primary: act.triggerLocator, fallbacks: [] },
                action: 'click',
                idempotent: false, // re-clicking add-row / toggling a checkbox is stateful — never auto-heal
                required: false,
                inputTier: 'native',
              } as Step,
            });
          }
        }
      }
      prevTriggerLocator = act.triggerLocator;
    }

    nodes.push({
      ownerLocator: c.locator,
      dependsOn: prevTriggerLocator, // must run after the last hop of its reveal path
      step: {
        id: uniqueId(slug(c.accessibleName || m.column)),
        bindsTo: m.column,
        locator: { primary: c.locator, fallbacks: c.locatorFallbacks ?? [] },
        action: c.strategy.action,
        idempotent: true,
        required: path.length > 0 ? false : true, // revealed (branch) fields are conditional; the human confirms at ratify
        inputTier: c.strategy.inputTier,
        ...(c.strategy.strategy ? { strategy: c.strategy.strategy } : {}),
        ...(c.strategy.verify ? { verify: c.strategy.verify } : {}),
        ...(c.widgetContract ? { widgetContract: c.widgetContract } : {}), // F6
      } as Step,
    });
  }

  return { steps: orderByDependency(nodes), pending };
}

// Stable ordering so every step runs AFTER the trigger it depends on (a revealed
// field after its trigger field / activation step). A stable topological sort:
// preserves the natural order except where a dependency forces a later position.
function orderByDependency(nodes: Array<{ step: Step; dependsOn?: string; ownerLocator?: string }>): Step[] {
  const emitted = new Set<number>();
  const producedBy = new Map<string, number>(); // locator → index of the step that establishes it
  nodes.forEach((n, i) => {
    if (n.ownerLocator !== undefined && !producedBy.has(n.ownerLocator)) producedBy.set(n.ownerLocator, i);
  });

  const out: Step[] = [];
  const visit = (i: number, stack: Set<number>): void => {
    if (emitted.has(i) || stack.has(i)) return; // already placed or a cycle guard
    stack.add(i);
    const dep = nodes[i]!.dependsOn;
    if (dep !== undefined) {
      const j = producedBy.get(dep);
      if (j !== undefined && j !== i) visit(j, stack);
    }
    stack.delete(i);
    if (emitted.has(i)) return;
    emitted.add(i);
    out.push(nodes[i]!.step);
  };
  for (let i = 0; i < nodes.length; i++) visit(i, new Set());
  return out;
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

// Drop steps whose primary locator collides with an earlier step's, keeping the
// first. Two steps resolving to the same element is unbuildable (the recipe schema
// rejects it), but on real forms two controls sometimes fuse to one locator (two
// "Category" selects, two number fields defaulting to placeholder "0"). Rather than
// fail the whole learn, we keep a valid, runnable draft and REPORT the collisions —
// the coverage gate (computed on the pre-dedupe steps) still surfaces them so a
// human sees exactly which fields need a better locator. (§ "loud-partial".)
export function dedupeStepsByLocator(steps: Step[]): { steps: Step[]; dropped: Array<{ id: string; column?: string; primary: string; owner: string }> } {
  const owner = new Map<string, string>(); // locator.primary → first step id
  const kept: Step[] = [];
  const dropped: Array<{ id: string; column?: string; primary: string; owner: string }> = [];
  for (const s of steps) {
    const prior = owner.get(s.locator.primary);
    if (prior !== undefined) {
      dropped.push({ id: s.id, ...(s.bindsTo ? { column: s.bindsTo } : {}), primary: s.locator.primary, owner: prior });
      continue;
    }
    owner.set(s.locator.primary, s.id);
    kept.push(s);
  }
  return { steps: kept, dropped };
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
    const degenerate = isDegenerateLocator(s.locator.primary);
    const duplicate = (primaryCount.get(s.locator.primary) ?? 0) > 1;
    if (degenerate) reasons.push('degenerate locator');
    if (duplicate) reasons.push('duplicate locator');
    if (reasons.length > 0) {
      // A locator can be both degenerate AND duplicate at once; degenerate is
      // the more actionable code to lead with (a duplicate that's ALSO
      // degenerate needs a better locator first — fixing the duplicate alone
      // wouldn't make it reliably buildable).
      const code: UnreachableCode = degenerate ? 'degenerate-locator' : 'duplicate-locator';
      issues.push({ stepId: s.id, column: s.bindsTo ?? '', primary: s.locator.primary, reason: reasons.join(' + '), detail: { code } });
    }
  }
  return issues;
}

// ---------------------------------------------------------------------------
// Repeat groups (RepeatGroup, recipe.ts) — the coverage-layer counterpart of
// assembleSteps() above, for repeated-row structures (SAP-style line items)
// detected at capture time (extension/src/learn/capture.ts's
// detectRepeatGroups()).
// ---------------------------------------------------------------------------

// One repeated-row cluster as capture.ts hands it off — the RepeatGroup
// shape, minus the parts (`id`, `bindsToArray`, and each field's `bindsTo`)
// that only exist once this function's identity/CSV-group binding runs.
export interface DetectedRepeatGroupInput {
  rowLocator: string;
  rowCount: number;
  groupName: string;
  fields: RawControl[];
}

export interface RepeatGroupSkip {
  groupName: string;
  reason: string;
}

export interface RepeatFieldSkip {
  groupName: string;
  column: string;
  reason: string;
  detail?: UnreachableDetail;
}

export interface RepeatGroupAssembly {
  repeatGroups: RepeatGroup[];
  skipped: RepeatGroupSkip[]; // a whole detected group that produced nothing usable
  pendingFields: RepeatFieldSkip[]; // one column within an otherwise-usable group
}

// Actions fillRepeatGroup() (shared/widget-strategies.ts) can actually drive
// today — MUST stay in sync with its REPEAT_FIELD_ACTIONS constant. A field
// classified with any other action (select/check/click) is deliberately left
// OUT of the assembled group rather than included to fail on every row of
// every future replay — the same "never a silent drop, but never a silent
// guaranteed-failure either" posture as assembleSteps()'s `pending` list.
const REPEATABLE_ACTIONS = new Set(['fill', 'combobox', 'select-by-click', 'select-many']);

// Group a flat CSV/record-schema column list by the SAME repeated-column-group
// convention shared/repeat-record.ts's groupRepeatedColumns applies to the
// actual record ("LineItem1_Qty", "LineItem2_Qty", ... -> basename "LineItem",
// field "Qty") — so a repeat group's fields are matched against REAL column
// names in bind mode, never invented ones.
function groupColumnsByRepeatedHeader(columns: string[]): Map<string, Set<string>> {
  const groups = new Map<string, Set<string>>();
  for (const header of columns) {
    const m = /^(.+?)(\d+)_(.+)$/.exec(header);
    if (!m) continue;
    const basename = m[1]!;
    const field = m[3]!;
    if (!groups.has(basename)) groups.set(basename, new Set());
    groups.get(basename)!.add(field);
  }
  return groups;
}

// Deterministic assembly for repeat groups — same philosophy as
// assembleSteps()/selfSchemaBinding(): the model/heuristics never decide HOW
// a field binds, only (in bind mode) which CSV column-group a detected group
// corresponds to; everything else is identity.
//
//   - Self-schema mode (opts.recordColumns absent): bindsToArray and each
//     field's bindsTo are slugs of the form's OWN names — identical in spirit
//     to selfSchemaBinding()'s "a control can only ever bind to its own
//     field."
//   - Bind mode (opts.recordColumns present, i.e. a CSV was supplied): a
//     detected group is matched against whichever CSV column-group's field
//     names overlap it best (case-insensitive), and only fields with a real
//     counterpart in that CSV group are included — a column this CSV doesn't
//     have is left out, not force-mapped.
export function assembleRepeatGroups(detected: DetectedRepeatGroupInput[], opts: { recordColumns?: string[] } = {}): RepeatGroupAssembly {
  const repeatGroups: RepeatGroup[] = [];
  const skipped: RepeatGroupSkip[] = [];
  const pendingFields: RepeatFieldSkip[] = [];
  const usedGroupIds = new Set<string>();
  const csvGroups = opts.recordColumns ? groupColumnsByRepeatedHeader(opts.recordColumns) : undefined;

  for (const group of detected) {
    const classified = group.fields.map((f) => classifyControl(f));

    // Resolve bindsToArray + a per-field column lookup, mode-dependent.
    let bindsToArray: string;
    let columnFor: (accessibleName: string) => string | undefined;
    if (csvGroups) {
      let bestBasename: string | undefined;
      let bestMap = new Map<string, string>();
      for (const [basename, fieldNames] of csvGroups) {
        const map = new Map<string, string>();
        for (const c of classified) {
          const hit = [...fieldNames].find((f) => f.toLowerCase() === c.accessibleName.trim().toLowerCase());
          if (hit) map.set(c.accessibleName, hit);
        }
        if (map.size > bestMap.size) {
          bestMap = map;
          bestBasename = basename;
        }
      }
      if (!bestBasename || bestMap.size === 0) {
        skipped.push({ groupName: group.groupName, reason: 'no matching CSV repeated-column group found (expected headers like "Name1_Field", "Name2_Field", ...)' });
        continue;
      }
      bindsToArray = bestBasename;
      columnFor = (name) => bestMap.get(name);
    } else {
      bindsToArray = slug(group.groupName);
      const used = new Set<string>();
      columnFor = (name) => {
        let col = slug(name);
        while (used.has(col)) col = `${col}-2`;
        used.add(col);
        return col;
      };
    }

    const fields: RepeatField[] = [];
    const usedFieldIds = new Set<string>();
    for (const c of classified) {
      if (!c.strategy.supported) {
        pendingFields.push({ groupName: group.groupName, column: c.accessibleName, reason: c.strategy.note ?? `${c.widgetClass} not yet drivable`, detail: { code: 'unsupported-widget' } });
        continue;
      }
      if (!REPEATABLE_ACTIONS.has(c.strategy.action)) {
        pendingFields.push({ groupName: group.groupName, column: c.accessibleName, reason: `action "${c.strategy.action}" is not yet supported inside a repeat group` });
        continue;
      }
      const bindsTo = columnFor(c.accessibleName);
      if (!bindsTo) continue; // bind mode only: this CSV group has no counterpart column for this field — left out, not force-mapped

      let fieldId = slug(c.accessibleName);
      while (usedFieldIds.has(fieldId)) fieldId = `${fieldId}-2`;
      usedFieldIds.add(fieldId);
      fields.push({
        id: fieldId,
        bindsTo,
        locator: { primary: c.locator, fallbacks: c.locatorFallbacks ?? [] },
        action: c.strategy.action,
        idempotent: true,
        required: true,
        inputTier: c.strategy.inputTier,
        ...(c.strategy.strategy ? { strategy: c.strategy.strategy } : {}),
        ...(c.strategy.verify ? { verify: c.strategy.verify } : {}),
      } as RepeatField);
    }
    if (fields.length === 0) {
      skipped.push({ groupName: group.groupName, reason: 'no field in this group could be bound to a drivable, repeat-group-supported control' });
      continue;
    }

    let groupId = slug(group.groupName);
    while (usedGroupIds.has(groupId)) groupId = `${groupId}-2`;
    usedGroupIds.add(groupId);

    repeatGroups.push({
      id: groupId,
      rowLocator: { primary: group.rowLocator, fallbacks: [] },
      bindsToArray,
      fields,
      maxRows: 200,
    } as RepeatGroup);
  }

  return { repeatGroups, skipped, pendingFields };
}
