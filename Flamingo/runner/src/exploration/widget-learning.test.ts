// P1 — widget-learning orchestrator. The live probing needs a browser (validated on the real
// portals), but the PURE parts are unit-tested here: which classes require a contract, how a
// probe value is chosen, and that a calendar's day-grid observation derives a complete contract.
import { describe, it, expect } from 'vitest';
import { CONTRACT_REQUIRED, probeValueFor, activationPlanLabel, parsePrerequisiteNames, matchControlByName } from './widget-learning.js';
import { deriveContract, type WidgetObservation } from '../../../shared/model/widget-contract.js';
import type { UnifiedFormModel, UfmControl } from '../../../shared/model/unified-form-model.js';
import type { Rule } from '../../../shared/exploration/rule-inference.js';

describe('P1 — contract-required widget classes', () => {
  it('covers every server-backed chooser, and nothing that needs no contract', () => {
    for (const w of ['aria-combobox', 'async-search-select', 'creatable-select', 'date-picker']) expect(CONTRACT_REQUIRED.has(w)).toBe(true);
    for (const w of ['text', 'number', 'checkbox', 'native-select', 'button-group', 'radio-group']) expect(CONTRACT_REQUIRED.has(w)).toBe(false);
  });
});

describe('P1 — probe value selection', () => {
  it('uses the name-matched record value when present', () => {
    expect(probeValueFor('Origin City', 'Mumbai')).toBe('Mumbai');
  });
  it('falls back to a safe short token when nothing matched (only needs options to render)', () => {
    expect(probeValueFor('Origin City', undefined)).toBe('a');
    expect(probeValueFor('Origin City', '   ')).toBe('a');
  });
});

describe('P1 — activation-path reconstruction from the UFM (the redesign)', () => {
  let n = 0;
  const reveal = (trigger: string, op: Rule['predicate']['op'], value: string | string[] | undefined, target: string): Rule => ({
    id: `r_${String(++n).padStart(8, '0')}`, type: 'structural', predicate: { control: trigger, op, value }, effect: { kind: 'reveal', target },
    support: 1, contradictions: 0, confidence: 0.7, evidence: [{ probeIndex: 0, interaction: 't' }], derivation: 'test', trace: 't',
  });
  const ctl = (o: Partial<UfmControl> & { id: string }): UfmControl => ({
    locator: o.id, widgetClass: 'async-search-select', accessibleName: o.id, required: false, presence: { kind: 'always' }, behavior: {}, constrainedBy: [], observations: 1, ...o,
  });
  const rEnq = reveal('Enquiry Type', 'in', ['Pick up', 'Pick up And ED'], 'Driver');
  const rMode = reveal('Mode of Shipment', '==', 'Road', 'From');
  const rIns = reveal('Insurance', 'checked', undefined, 'cargoCurrency');
  const ufm: UnifiedFormModel = {
    schemaVersion: '1.0', portalId: 'p', formId: 'enquiry',
    entry: { steps: [{ key: 'default' }] },
    controls: [
      ctl({ id: 'Enquiry Type', widgetClass: 'button-group', accessibleName: 'Enquiry Type' }),
      ctl({ id: 'Mode of Shipment', widgetClass: 'button-group', accessibleName: 'Mode of Shipment' }),
      ctl({ id: 'Insurance', widgetClass: 'checkbox', accessibleName: 'Insurance' }),
      ctl({ id: 'Driver', accessibleName: 'Driver', presence: { kind: 'conditional', activatedBy: [rEnq] } }),
      ctl({ id: 'From', accessibleName: 'From', presence: { kind: 'conditional', activatedBy: [rMode] } }),
      ctl({ id: 'cargoCurrency', widgetClass: 'aria-combobox', accessibleName: 'Currency', presence: { kind: 'conditional', activatedBy: [rIns] } }),
      ctl({ id: 'Orphan', accessibleName: 'Orphan', presence: { kind: 'conditional', activatedBy: [] } }),
      ctl({ id: 'POL', accessibleName: 'POL', presence: { kind: 'always' } }),
    ],
    rules: [rEnq, rMode, rIns],
  };
  it('always-present widget → base (no activation needed)', () => {
    expect(activationPlanLabel(ufm, 'POL')).toBe('base');
  });
  it('conditional-on-select widget → set the trigger to a specific value (first of an "in" set)', () => {
    expect(activationPlanLabel(ufm, 'Driver')).toBe('Enquiry Type=Pick up');
    expect(activationPlanLabel(ufm, 'From')).toBe('Mode of Shipment=Road');
  });
  it('conditional-on-toggle widget → check the trigger', () => {
    expect(activationPlanLabel(ufm, 'cargoCurrency')).toBe('Insurance✓');
  });
  it('conditional with no reveal-rule → null (stays a fail-loud rejection)', () => {
    expect(activationPlanLabel(ufm, 'Orphan')).toBeNull();
  });
});

describe('P2 — prerequisite discovery from guard text (pure)', () => {
  it('parses "please select X before selecting Y" → X', () => {
    expect(parsePrerequisiteNames('please select Country of Origin before selecting POL')).toEqual(['Country of Origin']);
  });
  it('parses "select X first"', () => {
    expect(parsePrerequisiteNames('Please select POL first')).toEqual(['POL']);
  });
  it('parses "select X to view …"', () => {
    expect(parsePrerequisiteNames('Select POL to view available ports')).toEqual(['POL']);
  });
  it('parses "X is required before …"', () => {
    expect(parsePrerequisiteNames('Country is required before city selection')).toContain('Country');
  });
  it('returns nothing for unrelated toast text', () => {
    expect(parsePrerequisiteNames('Saved successfully')).toEqual([]);
  });
  it('strips a leading "please" and surrounding punctuation', () => {
    expect(parsePrerequisiteNames('"select the Origin Port before continuing"')).toEqual(['Origin Port']);
  });
  it('P3 — also parses choose / pick / enter phrasings (placeholder hints)', () => {
    expect(parsePrerequisiteNames('Please choose POL first')).toEqual(['POL']);
    expect(parsePrerequisiteNames('Pick a Country to view ports')).toEqual(['Country']);
    expect(parsePrerequisiteNames('Enter Origin before searching')).toEqual(['Origin']);
  });
  it('P3 — parses a short standalone "X required" hint', () => {
    expect(parsePrerequisiteNames('Country of Origin required')).toEqual(['Country of Origin']);
  });
  it('P3 — ignores generic "this field is required" noise', () => {
    expect(parsePrerequisiteNames('This field is required')).toEqual([]);
    expect(parsePrerequisiteNames('required')).toEqual([]);
  });
});

describe('P2 — resolve a parsed name to a UFM control', () => {
  const controls = [{ accessibleName: 'Country of Origin' }, { accessibleName: 'POL' }, { accessibleName: 'Destination City' }];
  it('matches an exact name', () => {
    expect(matchControlByName('Country of Origin', controls)?.accessibleName).toBe('Country of Origin');
  });
  it('matches on token overlap', () => {
    expect(matchControlByName('origin country', controls)?.accessibleName).toBe('Country of Origin');
  });
  it('returns undefined when nothing plausibly matches', () => {
    expect(matchControlByName('Voyage Number', controls)).toBeUndefined();
  });
});

describe('P1 — calendar date-picker → complete contract', () => {
  // Shape a react-day-picker style grid observation as probeCalendarContract would capture it.
  const obs: WidgetObservation = {
    viewport: { w: 1538, h: 923 },
    overlays: [
      {
        role: 'grid',
        classes: ['rdp', 'absolute', 'bg-popover'],
        width: 320,
        height: 300,
        rows: [
          { tag: 'button', role: 'gridcell', classes: ['rdp-day'], clickable: true, text: '1' },
          { tag: 'button', role: 'gridcell', classes: ['rdp-day'], clickable: true, text: '2' },
        ],
      },
    ],
  };
  const c = deriveContract(obs, { widgetClass: 'date-picker' })!;
  it('opens by CLICK and discovers its days STATICally', () => {
    expect(c).not.toBeNull();
    expect(c.open).toBe('click');
    expect(c.discovery).toBe('static');
  });
  it('targets the grid container and carries a commit + verify', () => {
    expect(c.optionContainer).toBe('[role="grid"]');
    expect(c.commit).toBe('click-option');
    expect(c.verify).toEqual({ readBack: 'value', match: 'contains', normalize: 'none' });
  });
});
