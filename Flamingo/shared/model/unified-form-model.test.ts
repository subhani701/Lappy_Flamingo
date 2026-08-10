// G5 — Unified Form Model + merge. EXPLORATION-ENGINE-DESIGN.md §10. Validated against a rule
// model inferred from the same live-shaped Enquiry trace G4 uses, plus a union control set
// mixing base + revealed controls with conflicting observations (to prove merge/conflict rules).
import { describe, it, expect } from 'vitest';
import { inferRules, type ExplorationTraceLike } from '../exploration/rule-inference.js';
import { buildUFM, UFM_SCHEMA_VERSION, type BuildUfmInput, type UfmControlInput } from './unified-form-model.js';
import type { StructuralControl } from './form-state.js';

const ctl = (locator: string): StructuralControl => ({ locator, widgetClass: 'text', visible: true, enabled: true, required: false });

// Mode=Road reveals road fields + flips carrier options; Insurance reveals Cargo Value;
// Incoterms EXW/FCA + Direction=Crosstrade all reveal Enquiry Type.
const ENQUIRY_TRACE: ExplorationTraceLike = {
  edges: [
    {
      interaction: { kind: 'select-option', locator: 'getByLabel:Mode of Shipment', label: 'Mode of Shipment', value: 'Road' },
      delta: { added: [ctl('getByLabel:From'), ctl('getByLabel:To')], removed: [ctl('getByLabel:POL')], changed: [] },
      behavioral: [{ locator: 'getByLabel:Preferred Carrier' }],
    },
    {
      interaction: { kind: 'toggle', locator: 'getByLabel:Insurance', label: 'Insurance' },
      delta: { added: [ctl('getByLabel:Cargo Value')], removed: [], changed: [] },
      behavioral: [],
    },
    {
      interaction: { kind: 'select-option', locator: 'getByLabel:Incoterms', label: 'Incoterms', value: 'EXW' },
      delta: { added: [ctl('getByLabel:Enquiry Type')], removed: [], changed: [] },
      behavioral: [],
    },
    {
      interaction: { kind: 'select-option', locator: 'getByLabel:Incoterms', label: 'Incoterms', value: 'FCA' },
      delta: { added: [ctl('getByLabel:Enquiry Type')], removed: [], changed: [] },
      behavioral: [],
    },
  ],
};

const rules = inferRules(ENQUIRY_TRACE, 'enquiry');

// A union control set as the merged explorer output would supply it: base controls + the
// revealed ones. `Preferred Carrier` is observed TWICE with conflicting metadata to exercise
// the merge: once as bare text (base), once as a combobox with options + required (post-Mode).
const CONTROLS: UfmControlInput[] = [
  { locator: 'getByLabel:Mode of Shipment', accessibleName: 'Mode of Shipment', widgetClass: 'button-group', options: ['Sea', 'Air', 'Road'] },
  { locator: 'getByLabel:Incoterms', accessibleName: 'Incoterms', widgetClass: 'button-group', options: ['EXW', 'FCA'] },
  { locator: 'getByLabel:Insurance', accessibleName: 'Insurance', widgetClass: 'checkbox' },
  { locator: 'getByLabel:Preferred Carrier', accessibleName: 'Preferred Carrier', widgetClass: 'text', options: ['A', 'B'] },
  { locator: 'getByLabel:Preferred Carrier', accessibleName: 'Preferred Carrier', widgetClass: 'async-search-select', required: true, options: ['B', 'C'], verify: { readBack: 'value', match: 'contains', normalize: 'none' } },
  // revealed-only controls:
  { locator: 'getByLabel:From', accessibleName: 'From', widgetClass: 'async-search-select', required: true },
  { locator: 'getByLabel:To', accessibleName: 'To', widgetClass: 'async-search-select' },
  { locator: 'getByLabel:Cargo Value', accessibleName: 'Cargo Value', widgetClass: 'text', required: true },
  { locator: 'getByLabel:Enquiry Type', accessibleName: 'Enquiry Type', widgetClass: 'button-group', options: ['Import', 'Export'] },
];

const baseLocators = ['getByLabel:Mode of Shipment', 'getByLabel:Incoterms', 'getByLabel:Insurance', 'getByLabel:Preferred Carrier'];

const input: BuildUfmInput = { portalId: 'automation-voltusfreight-net', formId: 'enquiry', controls: CONTROLS, baseLocators, rules };
const ufm = buildUFM(input);
const byId = (id: string) => ufm.controls.find((c) => c.id === id)!;

describe('G5 — UFM shape + provenance', () => {
  it('is a versioned IR tagged with portal/form and carries the full rule set', () => {
    expect(ufm.schemaVersion).toBe(UFM_SCHEMA_VERSION);
    expect(ufm.portalId).toBe('automation-voltusfreight-net');
    expect(ufm.formId).toBe('enquiry');
    expect(ufm.rules).toBe(rules.rules);
    expect(ufm.entry.steps).toEqual([{ key: 'default' }]);
  });
  it('unions controls by stable identity — no duplicate ids', () => {
    const ids = ufm.controls.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('getByLabel:Preferred Carrier'); // the twice-observed control collapsed to one
  });
  it('is deterministically ordered by id', () => {
    const ids = ufm.controls.map((c) => c.id);
    expect(ids).toEqual([...ids].sort());
  });
});

describe('G5 — merge / conflict resolution (§10)', () => {
  const pc = () => byId('getByLabel:Preferred Carrier');
  it('required-in-ANY-branch ⇒ required (base=not-required, revealed=required → required)', () => {
    expect(pc().required).toBe(true);
  });
  it('prefers the specific widgetClass over a generic text observation', () => {
    expect(pc().widgetClass).toBe('async-search-select');
  });
  it('unions options preserving first-seen order (A,B ∪ B,C = A,B,C)', () => {
    expect(pc().options).toEqual(['A', 'B', 'C']);
  });
  it('records how many states the control was observed in', () => {
    expect(pc().observations).toBe(2);
    expect(byId('getByLabel:From').observations).toBe(1);
  });
  it('carries the verify contract from whichever observation defined it', () => {
    expect(pc().verify).toEqual({ readBack: 'value', match: 'contains', normalize: 'none' });
  });
});

describe('G5 — presence from reveal-rules', () => {
  it('base controls are always-present', () => {
    expect(byId('getByLabel:Mode of Shipment').presence).toEqual({ kind: 'always' });
    expect(byId('getByLabel:Insurance').presence.kind).toBe('always');
  });
  it('a revealed control is conditional, activatedBy the reveal-rule(s) that bring it in', () => {
    const from = byId('getByLabel:From').presence;
    expect(from.kind).toBe('conditional');
    if (from.kind !== 'conditional') throw new Error('unreachable');
    expect(from.activatedBy.length).toBeGreaterThan(0);
    expect(from.activatedBy.every((r) => r.effect.kind === 'reveal' && r.effect.target === 'getByLabel:From')).toBe(true);
    expect(from.activatedBy[0]!.predicate.control).toBe('getByLabel:Mode of Shipment');
  });
  it('Enquiry Type is activated by the MERGED Incoterms rule (EXW/FCA → op "in")', () => {
    const et = byId('getByLabel:Enquiry Type').presence;
    if (et.kind !== 'conditional') throw new Error('expected conditional');
    const incoterms = et.activatedBy.find((r) => r.predicate.control === 'getByLabel:Incoterms')!;
    expect(incoterms.predicate.op).toBe('in');
    expect(incoterms.predicate.value).toEqual(['EXW', 'FCA']);
  });
});

describe('G5 — behavior + fill-order from rules', () => {
  it('Preferred Carrier options DERIVE FROM Mode (constrainOptions → behavior.optionsDependOn)', () => {
    expect(byId('getByLabel:Preferred Carrier').behavior.optionsDependOn).toEqual(['getByLabel:Mode of Shipment']);
  });
  it('Preferred Carrier is constrainedBy an orderBefore rule (fill AFTER Mode)', () => {
    const c = byId('getByLabel:Preferred Carrier');
    expect(c.constrainedBy.length).toBeGreaterThan(0);
    expect(c.constrainedBy.every((r) => r.effect.kind === 'orderBefore' && r.effect.source === 'getByLabel:Mode of Shipment')).toBe(true);
  });
  it('a control with no dependency has empty behavior + no ordering constraint', () => {
    const et = byId('getByLabel:Enquiry Type');
    expect(et.behavior).toEqual({});
    expect(et.constrainedBy).toEqual([]);
  });
});

describe('G5 — determinism', () => {
  it('same input → identical UFM', () => {
    expect(buildUFM(input)).toEqual(buildUFM(input));
  });
});
