// Activation-step assembly (generalized F4b) — proves the learner turns a captured
// reveal into a runnable, correctly-ordered recipe:
//   - trigger that is itself a bound field  → NO forced activation; revealed field
//     is conditional and ORDERED AFTER the trigger (record value drives the reveal);
//   - add-row / unbound toggle              → a CLICK activation step before it;
//   - value-driven reveal on an unbound select → a `set-*` step with activateWith.
// Plus the schema rules for the new activateWith field.

import { describe, it, expect } from 'vitest';
import { assembleSteps, type Mapping } from '../../shared/coverage.js';
import type { IdentifiedControl, Activation } from '../../shared/form-model.js';
import { draftRecipeSchema } from '../../shared/recipe.js';

type Strat = IdentifiedControl['strategy'];
const fill: Strat = { action: 'fill', inputTier: 'native', supported: true };
const check: Strat = { action: 'check', inputTier: 'native', supported: true };

function ctrl(id: string, name: string, locator: string, strategy: Strat, path?: Activation[]): IdentifiedControl {
  return { id, tag: 'input', accessibleName: name, locator, widgetClass: 'text', strategy, ...(path ? { activationPath: path } : {}) } as IdentifiedControl;
}
const map = (column: string, controlId: string): Mapping => ({ column, controlId });

describe('assembleSteps — reveal activation', () => {
  it('bound-field trigger: no forced activation, revealed field is conditional and ordered AFTER the trigger', () => {
    const controls = [
      ctrl('c1', 'Hazardous', 'getByLabel:Hazardous', check),
      ctrl('c2', 'UN Number', 'getByLabel:UN Number', fill, [{ control: 'Hazardous', equals: 'checked', kind: 'check', triggerLocator: 'getByLabel:Hazardous' }]),
    ];
    // Mappings deliberately list the revealed field FIRST, to prove reordering.
    const { steps } = assembleSteps([map('un-number', 'c2'), map('hazardous', 'c1')], controls);
    expect(steps.map((s) => s.id)).toEqual(['hazardous', 'un-number']); // trigger first
    expect(steps.every((s) => s.action !== 'click')).toBe(true); // no forced activation click
    const revealed = steps.find((s) => s.id === 'un-number')!;
    expect(revealed.required).toBe(false); // conditional
  });

  it('add-row trigger (unbound): emits a click activation step before the revealed field', () => {
    const controls = [
      ctrl('c3', 'Email', 'getByLabel:Email', fill, [{ control: 'add-email', equals: 'added', kind: 'add-row', triggerLocator: 'css:[aria-label="add-email"]' }]),
    ];
    const { steps } = assembleSteps([map('email', 'c3')], controls);
    expect(steps.map((s) => `${s.action}:${s.id}`)).toEqual(['click:open-add-email', 'fill:email']);
    expect(steps[0]!.bindsTo).toBeUndefined();
    expect(steps[1]!.required).toBe(false);
  });

  it('value-driven reveal on an unbound select: emits a set-* step with activateWith', () => {
    const controls = [
      ctrl('c4', 'UN Class', 'getByLabel:UN Class', fill, [{
        control: 'Category', equals: 'Hazardous', kind: 'select-value',
        triggerLocator: 'getByLabel:Category', triggerAction: 'select-by-click', value: 'Hazardous',
      }]),
    ];
    const { steps } = assembleSteps([map('un-class', 'c4')], controls);
    const setStep = steps[0]!;
    expect(setStep.action).toBe('select-by-click');
    expect(setStep.activateWith).toBe('Hazardous');
    expect(setStep.bindsTo).toBeUndefined();
    expect(setStep.verify).toBeDefined();
    expect(steps[1]!.id).toBe('un-class');
  });

  it('multi-hop path: a two-choice branch emits both activations in order, then the field', () => {
    // Field reached by Incoterms=EXW (button-group, unbound) → Enquiry Type=Export
    // (unbound). Both hops forced, in order, then the deep field.
    const controls = [
      ctrl('c5', 'Export Declaration No', 'getByLabel:Export Declaration No', fill, [
        { control: 'Incoterms', equals: 'EXW', kind: 'select-value', triggerLocator: 'getByLabel:Incoterms', triggerAction: 'select-by-click', value: 'EXW' },
        { control: 'Enquiry Type', equals: 'Export', kind: 'select-value', triggerLocator: 'getByLabel:Enquiry Type', triggerAction: 'select-by-click', value: 'Export' },
      ]),
    ];
    const { steps } = assembleSteps([map('export-declaration-no', 'c5')], controls);
    expect(steps.map((s) => s.id)).toEqual(['set-incoterms', 'set-enquiry-type', 'export-declaration-no']);
    expect(steps[0]!.activateWith).toBe('EXW');
    expect(steps[1]!.activateWith).toBe('Export');
    expect(steps[2]!.required).toBe(false);
  });

  it('shared branch prefix: two fields behind the same choice emit ONE activation', () => {
    const path = (v: string): Activation[] => [{ control: 'Category', equals: v, kind: 'select-value', triggerLocator: 'getByLabel:Category', triggerAction: 'select-by-click', value: v }];
    const controls = [
      ctrl('c6', 'UN Number', 'getByLabel:UN Number', fill, path('Hazardous')),
      ctrl('c7', 'UN Class', 'getByLabel:UN Class', fill, path('Hazardous')),
    ];
    const { steps } = assembleSteps([map('un-number', 'c6'), map('un-class', 'c7')], controls);
    expect(steps.filter((s) => s.id.startsWith('set-category'))).toHaveLength(1);
    expect(steps.map((s) => s.id)).toEqual(['set-category', 'un-number', 'un-class']);
  });
});

describe('recipe schema — activateWith', () => {
  const base = {
    portalId: 'p',
    entryUrl: '',
    readySelector: 'h1',
    submit: { locator: { primary: 'getByRole:button[name="Save"]', fallbacks: [] }, idempotent: false as const },
  };

  it('accepts a value step carrying activateWith instead of bindsTo', () => {
    const r = draftRecipeSchema.safeParse({
      ...base,
      steps: [{ id: 'set-category', activateWith: 'Hazardous', locator: { primary: 'getByLabel:Category', fallbacks: [] }, action: 'select-by-click', idempotent: false, required: false, inputTier: 'native', verify: { readBack: 'text', match: 'contains', normalize: 'none' } }],
    });
    expect(r.success).toBe(true);
  });

  it('rejects a step with BOTH bindsTo and activateWith', () => {
    const r = draftRecipeSchema.safeParse({
      ...base,
      steps: [{ id: 'x', bindsTo: 'a', activateWith: 'b', locator: { primary: 'getByLabel:X', fallbacks: [] }, action: 'fill', idempotent: true, required: true, inputTier: 'native' }],
    });
    expect(r.success).toBe(false);
  });

  it('rejects activateWith on a click step', () => {
    const r = draftRecipeSchema.safeParse({
      ...base,
      steps: [{ id: 'x', activateWith: 'b', locator: { primary: 'getByLabel:X', fallbacks: [] }, action: 'click', idempotent: false, required: false, inputTier: 'native' }],
    });
    expect(r.success).toBe(false);
  });
});
