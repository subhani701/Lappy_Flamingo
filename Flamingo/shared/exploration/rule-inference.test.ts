// G4 — Rule Inference Engine. Validated against a synthetic trace whose SHAPE mirrors the
// real live Enquiry exploration (Mode=Road reveals road fields + flips carrier options;
// Insurance reveals cargo value; Incoterms EXW/FCA both reveal Enquiry Type → merged).
import { describe, it, expect } from 'vitest';
import { inferRules, confidenceOf, isTentative, RULE_MODEL_SCHEMA_VERSION, type ExplorationTraceLike, type Rule } from './rule-inference.js';
import type { StructuralControl } from '../model/form-state.js';

const ctl = (locator: string): StructuralControl => ({ locator, widgetClass: 'text', visible: true, enabled: true, required: false });
const noDelta = { added: [], removed: [], changed: [] };

// Trace shaped exactly like the live Enquiry evidence.
const ENQUIRY_TRACE: ExplorationTraceLike = {
  edges: [
    {
      interaction: { kind: 'select-option', locator: 'getByLabel:Mode of Shipment', label: 'Mode of Shipment', value: 'Road' },
      delta: { added: [ctl('getByLabel:From'), ctl('getByLabel:To'), ctl('getByLabel:Border Charges'), ctl('getByLabel:Preferred Road Carrier')], removed: [ctl('getByLabel:POL'), ctl('getByLabel:POD')], changed: [] },
      behavioral: [{ locator: 'getByLabel:Preferred Carrier' }],
    },
    {
      interaction: { kind: 'toggle', locator: 'getByLabel:Insurance', label: 'Insurance' },
      delta: { added: [ctl('getByLabel:Cargo Value *'), ctl('[class*="popover-container-cargoCurrency"] input')], removed: [], changed: [] },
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
    {
      interaction: { kind: 'select-option', locator: 'getByLabel:Direction', label: 'Direction', value: 'Crosstrade' },
      delta: { added: [ctl('getByLabel:Enquiry Type')], removed: [], changed: [] },
      behavioral: [],
    },
  ],
};

const model = inferRules(ENQUIRY_TRACE, 'enquiry');
const find = (pred: (r: Rule) => boolean): Rule | undefined => model.rules.find(pred);

describe('G4 — model shape', () => {
  it('is a versioned rule IR referencing its trace', () => {
    expect(model.schemaVersion).toBe(RULE_MODEL_SCHEMA_VERSION);
    expect(model.trace).toBe('enquiry');
    expect(model.rules.length).toBeGreaterThan(0);
  });
  it('every rule carries evidence, confidence, contradictions, derivation, trace', () => {
    for (const r of model.rules) {
      expect(r.id).toMatch(/^r_[0-9a-f]{8}$/);
      expect(r.evidence.length).toBeGreaterThan(0);
      expect(r.confidence).toBeGreaterThan(0);
      expect(r.contradictions).toBe(0);
      expect(r.derivation).toBeTruthy();
      expect(r.trace).toBe('enquiry');
    }
  });
});

describe('G4 — structural reveal rules', () => {
  it('Mode=="Road" THEN reveal(From)', () => {
    const r = find((x) => x.type === 'structural' && x.effect.kind === 'reveal' && x.effect.target === 'getByLabel:From')!;
    expect(r.predicate).toEqual({ control: 'getByLabel:Mode of Shipment', op: '==', value: 'Road' });
    expect(r.derivation).toBe('structural-reveal:diff-add');
  });
  it('Mode=="Road" THEN hide(POL) — the mutually-exclusive branch', () => {
    expect(find((x) => x.effect.kind === 'hide' && x.effect.target === 'getByLabel:POL')).toBeTruthy();
  });
  it('Insurance checked THEN reveal(Cargo Value)', () => {
    const r = find((x) => x.effect.kind === 'reveal' && x.effect.target === 'getByLabel:Cargo Value *')!;
    expect(r.predicate).toEqual({ control: 'getByLabel:Insurance', op: 'checked' });
  });
});

describe('G4 — merge: two Incoterms values revealing the same target → one "in" rule', () => {
  const r = find((x) => x.predicate.control === 'getByLabel:Incoterms' && x.effect.target === 'getByLabel:Enquiry Type')!;
  it('merges EXW + FCA into op "in"', () => {
    expect(r.predicate.op).toBe('in');
    expect(r.predicate.value).toEqual(['EXW', 'FCA']);
  });
  it('support = 2, confidence rises above the single-observation level', () => {
    expect(r.support).toBe(2);
    expect(r.confidence).toBeCloseTo(confidenceOf(2, 0)); // 3/4
  });
  it('keeps the Direction=Crosstrade → Enquiry Type as a SEPARATE rule (different predicate control)', () => {
    const d = find((x) => x.predicate.control === 'getByLabel:Direction' && x.effect.target === 'getByLabel:Enquiry Type')!;
    expect(d.predicate).toEqual({ control: 'getByLabel:Direction', op: '==', value: 'Crosstrade' });
    expect(d.id).not.toBe(r.id);
  });
});

describe('G4 — behavioral + ordering rules (Country→Port class)', () => {
  it('Mode set THEN constrainOptions(Preferred Carrier, derivedFrom Mode)', () => {
    const r = find((x) => x.type === 'behavioral' && x.effect.target === 'getByLabel:Preferred Carrier')!;
    expect(r.effect.kind).toBe('constrainOptions');
    expect(r.effect.source).toBe('getByLabel:Mode of Shipment');
    expect(r.predicate.op).toBe('set');
  });
  it('emits an ordering rule: fill Mode before Preferred Carrier', () => {
    const r = find((x) => x.type === 'ordering' && x.effect.target === 'getByLabel:Preferred Carrier')!;
    expect(r.effect.kind).toBe('orderBefore');
    expect(r.effect.source).toBe('getByLabel:Mode of Shipment');
  });
});

describe('G4 — confidence + determinism', () => {
  it('confidenceOf is Laplace-smoothed and monotone', () => {
    expect(confidenceOf(1, 0)).toBeCloseTo(2 / 3);
    expect(confidenceOf(2, 0)).toBeCloseTo(3 / 4);
    expect(confidenceOf(1, 1)).toBeCloseTo(2 / 4);
    expect(confidenceOf(5, 0)).toBeGreaterThan(confidenceOf(2, 0));
  });
  it('a single-observation rule is tentative (0.67 < 0.7); a twice-confirmed one is trusted', () => {
    const single = find((x) => x.effect.target === 'getByLabel:Cargo Value *')!;
    const merged = find((x) => x.predicate.op === 'in')!; // support 2 → 0.75
    expect(single.support).toBe(1);
    expect(isTentative(single)).toBe(true);
    expect(isTentative(merged)).toBe(false);
  });
  it('re-running inference on the same trace yields identical rule ids (deterministic)', () => {
    const again = inferRules(ENQUIRY_TRACE, 'enquiry');
    expect(again.rules.map((r) => r.id)).toEqual(model.rules.map((r) => r.id));
  });
});

// G7 — compound (multi-hop) rules from depth-2 edges (path = [trigger, direct]).
describe('G4 ← G7 — compound rules from 2-hop edges', () => {
  const TWO_HOP: ExplorationTraceLike = {
    edges: [
      // single-hop: Incoterms=EXW reveals Enquiry Type
      { interaction: { kind: 'select-option', locator: 'getByLabel:Incoterms', label: 'Incoterms', value: 'EXW' }, delta: { added: [ctl('getByLabel:Enquiry Type')], removed: [], changed: [] }, behavioral: [] },
      // 2-hop: (Incoterms=EXW) THEN Enquiry Type=Pick up reveals Consignee
      {
        interaction: { kind: 'select-option', locator: 'getByLabel:Enquiry Type', label: 'Enquiry Type', value: 'Pick up' },
        path: [
          { kind: 'select-option', locator: 'getByLabel:Incoterms', label: 'Incoterms', value: 'EXW' },
          { kind: 'select-option', locator: 'getByLabel:Enquiry Type', label: 'Enquiry Type', value: 'Pick up' },
        ],
        delta: { added: [ctl('getByLabel:Consignee')], removed: [], changed: [] },
        behavioral: [],
      },
    ],
  };
  const m = inferRules(TWO_HOP, 't2');
  const consignee = m.rules.find((r) => r.effect.kind === 'reveal' && r.effect.target === 'getByLabel:Consignee')!;

  it('the 2-hop reveal has the DIRECT predicate (Enquiry Type==Pick up)', () => {
    expect(consignee.predicate).toEqual({ control: 'getByLabel:Enquiry Type', op: '==', value: 'Pick up' });
  });
  it('and carries the CONTEXT prefix (Incoterms==EXW must hold first)', () => {
    expect(consignee.context).toEqual([{ control: 'getByLabel:Incoterms', op: '==', value: 'EXW' }]);
    expect(consignee.derivation).toBe('structural-reveal:2hop-diff-add');
  });
  it('a single-hop rule has NO context', () => {
    const enq = m.rules.find((r) => r.effect.target === 'getByLabel:Enquiry Type')!;
    expect(enq.context).toBeUndefined();
  });
  it('a compound rule never merges with a same-predicate single-hop rule (distinct ids)', () => {
    const enq = m.rules.find((r) => r.effect.target === 'getByLabel:Enquiry Type')!;
    expect(consignee.id).not.toBe(enq.id);
  });
  it('is deterministic', () => {
    expect(inferRules(TWO_HOP, 't2').rules.map((r) => r.id)).toEqual(m.rules.map((r) => r.id));
  });
});
