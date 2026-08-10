// Executes a `repeat-group` step (shared/recipe/recipe.ts §1.4 / shared/recipe/repeat.ts).
//
// Before this file existed, `repeat-group` was accepted by the recipe SCHEMA
// but had no runtime consumer anywhere — fill-form.ts's `applyStep` fell
// through to `false` for it, so every repeat-group step failed as "value
// rejected" no matter what. This is also the fix for the wrong-row-corruption
// class of bug: `expandRepeatGroup` turns the bound collection into an ordered
// op sequence addressed by 0-based POSITION ("the Nth rendered row"), and this
// file re-resolves that position against the LIVE DOM on every single op via
// `resolveAll` — never a locator or index frozen at the start of the run. If a
// row is added or removed mid-run, the NEXT op still targets the physically
// correct row, because "row i" is re-queried, not remembered.
//
// Scope of this pass: only row/option fields whose action is native
// (`select` | `check` | `click`) are actually driven here. `fill` / `combobox`
// / `upload` inside a repeat group need the SAME trusted-input transport the
// top-level flat steps get from background.ts's widget-strategies loop — but
// that loop and shared/runtime/widget-strategies.ts's DomBridge have no
// per-row scope parameter yet. Rather than guess at an unscoped fill (which
// could silently write into the WRONG row), those fields fail loud with a
// clear note. Wiring row-scoped trusted input through DomBridge is real,
// separate follow-up work, not something to fake here.

import type { Step, RepeatField, RepeatPlan } from '../../../../shared/recipe/recipe.js';
import type { StepResult } from '../types.js';
import { expandRepeatGroup, type RepeatGroupSpec, type RepeatRow } from '../../../../shared/recipe/repeat.js';
import { resolveChain, resolveAll } from '../locator/resolve.js';
import { synthClickElement } from '../input/synthetic-click.js';
import { applySelect } from './apply-select.js';
import { applyCheck } from './apply-check.js';

const TRUSTED_ONLY_ACTIONS = new Set<Step['action']>(['fill', 'combobox', 'upload']);

export function fillRepeatGroup(step: Step, record: Record<string, unknown>): StepResult[] {
  const plan = step.repeat;
  if (!plan || step.bindsTo === undefined) {
    return [{ id: step.id, action: step.action, ok: false, note: 'repeat-group step is missing its repeat plan' }];
  }

  const rows = record[step.bindsTo];
  if (!Array.isArray(rows)) {
    return [{ id: step.id, action: step.action, ok: false, note: `no data collection "${step.bindsTo}"` }];
  }
  if (rows.length === 0) {
    // An empty line-item collection is a legitimate "nothing to add" — never a
    // failure on its own.
    return [{ id: step.id, action: step.action, ok: true, note: 'no rows in collection — nothing to fill' }];
  }

  const spec: RepeatGroupSpec = {
    collection: plan.collection,
    optionColumn: plan.optionColumn,
    rowColumn: plan.rowColumn,
    optionFields: plan.optionFields.map((f) => f.column),
    rowFields: plan.rowFields.map((f) => f.column),
  };
  const fieldByColumn = new Map<string, RepeatField>([...plan.optionFields, ...plan.rowFields].map((f) => [f.column, f]));
  const ops = expandRepeatGroup(spec, rows as RepeatRow[]);

  const results: StepResult[] = [];
  const record1 = (r: StepResult): void => void results.push(r);

  for (const op of ops) {
    if (op.op === 'add-option') {
      const found = resolveChain(plan.addOption);
      if (!found) { record1(fail(step, `add-option trigger not found (option ${op.optionIndex})`, 'click')); continue; }
      synthClickElement(found.element);
      continue;
    }

    if (op.op === 'add-row') {
      // Scoped to the CURRENT option's container so "Add Row" for option 2
      // clicks option 2's own trigger, never option 1's.
      const optionRoot = optionContainerAt(plan, op.optionIndex);
      if (!optionRoot) { record1(fail(step, `add-row: option ${op.optionIndex} container not found`, 'click')); continue; }
      const found = resolveChain(plan.addRow, optionRoot);
      if (!found) { record1(fail(step, `add-row trigger not found (option ${op.optionIndex}, row ${op.rowIndex})`, 'click')); continue; }
      synthClickElement(found.element);
      continue;
    }

    if (op.op === 'fill-option') {
      const optionRoot = optionContainerAt(plan, op.optionIndex);
      if (!optionRoot) { record1(fail(step, `option ${op.optionIndex} container not found`, 'fill')); continue; }
      for (const r of fillFields(step, plan.optionFields, fieldByColumn, op.values, optionRoot, `option${op.optionIndex}`)) record1(r);
      continue;
    }

    // fill-row
    const rowRoot = rowContainerAt(plan, op.optionIndex, op.rowIndex);
    if (!rowRoot) { record1(fail(step, `row ${op.rowIndex} of option ${op.optionIndex} container not found`, 'fill')); continue; }
    for (const r of fillFields(step, plan.rowFields, fieldByColumn, op.values, rowRoot, `option${op.optionIndex}row${op.rowIndex}`)) record1(r);
  }

  return results;
}

// Re-resolved fresh on every call — see the file-level doc comment on why this
// must never be cached across ops.
function optionContainerAt(plan: RepeatPlan, optionIndex: number): Element | null {
  return resolveAll(plan.optionContainer)[optionIndex] ?? null;
}
function rowContainerAt(plan: RepeatPlan, optionIndex: number, rowIndex: number): Element | null {
  const optionRoot = optionContainerAt(plan, optionIndex);
  const rows = optionRoot ? resolveAll(plan.rowContainer, optionRoot) : resolveAll(plan.rowContainer);
  return rows[rowIndex] ?? null;
}

function fail(step: Step, note: string, action: Step['action']): StepResult {
  return { id: step.id, action, ok: false, note };
}

function fillFields(
  step: Step,
  fields: RepeatField[],
  fieldByColumn: Map<string, RepeatField>,
  values: RepeatRow,
  root: Element,
  where: string,
): StepResult[] {
  const out: StepResult[] = [];
  for (const column of Object.keys(values)) {
    const field = fieldByColumn.get(column);
    if (!field) continue; // a values() key that isn't one of this group's declared fields
    const value = values[column];
    const id = `${step.id}:${where}:${column}`;
    if (value === undefined || value === '') continue; // nothing to write for this row/column

    if (TRUSTED_ONLY_ACTIONS.has(field.action)) {
      out.push({ id, action: field.action, ok: false, note: 'repeat-group field needs trusted input — row-scoped trusted transport not yet supported' });
      continue;
    }

    const found = resolveChain(field.locator, root);
    if (!found) {
      out.push({ id, action: field.action, ok: false, note: 'field not found in row/option' });
      continue;
    }

    if (field.action === 'click') {
      synthClickElement(found.element);
      out.push({ id, action: field.action, ok: true, drift: found.usedFallback });
      continue;
    }

    const applied =
      field.action === 'select' ? applySelect(found.element, value) : field.action === 'check' ? applyCheck(found.element, value === 'true' || value === '1') : false;
    out.push({ id, action: field.action, ok: applied, value: applied ? value : undefined, note: applied ? undefined : 'value rejected', drift: found.usedFallback });
  }
  return out;
}
