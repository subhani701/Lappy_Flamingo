// G6 — Recipe Compiler. EXPLORATION-ENGINE-DESIGN.md §11. The compiler is a pure deterministic
// UFM → validated-recipe transformation. These tests prove: a clean compile assembles a
// schema-valid recipe; activation is inserted from reveal-rules (bound-trigger ordering vs
// unbound-toggle press); and EVERY fail-loud condition fires with traceable evidence rather than
// a silent repair. UFMs are built by hand for precise control over presence/rules.
import { describe, it, expect } from 'vitest';
import { compileRecipe, type Binding, type CompileEnv } from './compiler.js';
import type { UnifiedFormModel, UfmControl } from '../model/unified-form-model.js';
import type { Rule } from '../exploration/rule-inference.js';
import type { SuccessCheck } from './recipe.js';

let ruleN = 0;
const mkRule = (over: Partial<Rule>): Rule => ({
  id: `r_${String(++ruleN).padStart(8, '0')}`,
  type: 'structural',
  predicate: { control: 'x', op: '==', value: 'v' },
  effect: { kind: 'reveal', target: 'y' },
  support: 1,
  contradictions: 0,
  confidence: 0.67,
  evidence: [{ probeIndex: 0, interaction: 'test' }],
  derivation: 'test',
  trace: 't',
  ...over,
});
const mkControl = (o: Partial<UfmControl> & { id: string }): UfmControl => ({
  locator: o.id,
  widgetClass: 'text',
  accessibleName: o.id,
  required: false,
  presence: { kind: 'always' },
  behavior: {},
  constrainedBy: [],
  observations: 1,
  ...o,
});
const mkUfm = (controls: UfmControl[], rules: Rule[] = []): UnifiedFormModel => ({
  schemaVersion: '1.0',
  portalId: 'automation-voltusfreight-net',
  formId: 'enquiry',
  entry: { steps: [{ key: 'default' }], readySelector: 'getByRole:heading' },
  controls,
  rules,
});

const SUCCESS: SuccessCheck = { confirmationRegex: 'saved', readFrom: 'getByText:Saved', mustContainText: [], errorMarkers: ['error'] };
const FULL_ENV: CompileEnv = { version: 3, createdAt: '2026-08-03T00:00:00Z', createdBy: 'design-agent', entryUrl: 'https://automation.voltusfreight.net/enquiry', readySelector: 'getByRole:heading', submitLocator: 'getByRole:button', successCheck: SUCCESS };

describe('G6 — clean compile → validated recipe', () => {
  const ufm = mkUfm([mkControl({ id: 'name', accessibleName: 'Name', required: true }), mkControl({ id: 'email', accessibleName: 'Email' })]);
  const bindings: Binding[] = [
    { column: 'Contact Name', controlId: 'name' },
    { column: 'Email Address', controlId: 'email' },
  ];
  const res = compileRecipe(ufm, bindings, FULL_ENV);

  it('compiles with no errors and assembles a schema-valid recipe', () => {
    expect(res.errors).toEqual([]);
    expect(res.ok).toBe(true);
    expect(res.recipe).toBeDefined();
    expect(res.recipe!.version).toBe(3);
    expect(res.recipe!.portalId).toBe('automation-voltusfreight-net');
  });
  it('emits one field step per binding, kebab ids, correct actions', () => {
    expect(res.steps.map((s) => s.id)).toEqual(['contact-name', 'email-address']);
    expect(res.steps.every((s) => s.action === 'fill' && s.idempotent === true)).toBe(true);
    expect(res.steps.find((s) => s.id === 'contact-name')!.bindsTo).toBe('Contact Name');
  });
  it('the submit is categorically non-idempotent (§3.3)', () => {
    expect(res.recipe!.submit.idempotent).toBe(false);
  });
  it('required flows from the UFM (Name required, Email not)', () => {
    expect(res.steps.find((s) => s.id === 'contact-name')!.required).toBe(true);
    expect(res.steps.find((s) => s.id === 'email-address')!.required).toBe(false);
  });
});

describe('G6 — activation from reveal-rules', () => {
  it('bound trigger ⇒ ordering edge (fill trigger first), revealed field becomes conditional', () => {
    const reveal = mkRule({ predicate: { control: 'mode', op: '==', value: 'Road' }, effect: { kind: 'reveal', target: 'from' } });
    const ufm = mkUfm(
      [
        mkControl({ id: 'mode', accessibleName: 'Mode of Shipment', widgetClass: 'button-group' }),
        mkControl({ id: 'from', accessibleName: 'From', widgetClass: 'async-search-select', required: true, verify: { readBack: 'value', match: 'contains', normalize: 'none' }, presence: { kind: 'conditional', activatedBy: [reveal] } }),
      ],
      [reveal],
    );
    const res = compileRecipe(ufm, [{ column: 'Mode', controlId: 'mode' }, { column: 'From', controlId: 'from' }], FULL_ENV);
    expect(res.errors).toEqual([]);
    expect(res.report.activationSteps).toBe(0); // trigger is a bound field — no separate step
    expect(res.report.ordering).toContainEqual({ before: 'mode', after: 'from', reason: `activation: rule ${reveal.id}` });
    expect(res.steps.map((s) => s.id)).toEqual(['mode', 'from']); // mode ordered before from
    expect(res.steps.find((s) => s.id === 'from')!.required).toBe(false); // conditional on a data-driven trigger
  });

  it('unbound toggle trigger ⇒ a press activation step (idempotent:false) before the field', () => {
    const reveal = mkRule({ predicate: { control: 'insurance', op: 'checked' }, effect: { kind: 'reveal', target: 'cargo' } });
    const ufm = mkUfm(
      [
        mkControl({ id: 'insurance', accessibleName: 'Insurance', widgetClass: 'checkbox' }),
        mkControl({ id: 'cargo', accessibleName: 'Cargo Value', required: true, presence: { kind: 'conditional', activatedBy: [reveal] } }),
      ],
      [reveal],
    );
    const res = compileRecipe(ufm, [{ column: 'Cargo Value', controlId: 'cargo' }], FULL_ENV); // insurance NOT bound
    expect(res.errors).toEqual([]);
    expect(res.report.activationSteps).toBe(1);
    const act = res.steps.find((s) => s.action === 'click')!;
    expect(act.idempotent).toBe(false);
    expect(act.bindsTo).toBeUndefined();
    expect(res.steps.indexOf(act)).toBeLessThan(res.steps.findIndex((s) => s.id === 'cargo-value'));
    expect(res.report.droppedDeadNodes).not.toContain('insurance'); // it's an activation trigger, not dead
  });

  it('G7 compound rule ⇒ the FULL 2-step activation path compiles in order (context → direct → field)', () => {
    // (Incoterms=EXW) THEN Enquiry Type=Pick up THEN reveal(Consignee) — a 2-hop rule.
    const reveal = mkRule({
      predicate: { control: 'enqType', op: '==', value: 'Pick up' },
      context: [{ control: 'incoterms', op: '==', value: 'EXW' }],
      effect: { kind: 'reveal', target: 'consignee' },
    });
    const ufm = mkUfm(
      [
        mkControl({ id: 'incoterms', accessibleName: 'Incoterms', widgetClass: 'button-group' }),
        mkControl({ id: 'enqType', accessibleName: 'Enquiry Type', widgetClass: 'button-group' }),
        mkControl({ id: 'consignee', accessibleName: 'Consignee', widgetClass: 'text', presence: { kind: 'conditional', activatedBy: [reveal] } }),
      ],
      [reveal],
    );
    const res = compileRecipe(ufm, [{ column: 'Incoterms', controlId: 'incoterms' }, { column: 'Enquiry Type', controlId: 'enqType' }, { column: 'Consignee', controlId: 'consignee' }], FULL_ENV);
    expect(res.errors).toEqual([]);
    // both context and direct trigger are ordered before the revealed control...
    expect(res.report.ordering).toContainEqual({ before: 'incoterms', after: 'consignee', reason: `activation: rule ${reveal.id}` });
    expect(res.report.ordering).toContainEqual({ before: 'enqType', after: 'consignee', reason: `activation: rule ${reveal.id}` });
    // ...and the context is ordered before the direct trigger (Incoterms before Enquiry Type)
    expect(res.report.ordering).toContainEqual({ before: 'incoterms', after: 'enqType', reason: `activation-order: rule ${reveal.id}` });
    // final compiled order respects the full chain
    const ids = res.steps.map((s) => s.id);
    expect(ids.indexOf('incoterms')).toBeLessThan(ids.indexOf('enquiry-type'));
    expect(ids.indexOf('enquiry-type')).toBeLessThan(ids.indexOf('consignee'));
  });

  it('G7 compound rule with an UNBOUND literal context ⇒ fail loud (cannot set a literal on an unbound control)', () => {
    const reveal = mkRule({
      predicate: { control: 'enqType', op: '==', value: 'Pick up' },
      context: [{ control: 'incoterms', op: '==', value: 'EXW' }],
      effect: { kind: 'reveal', target: 'consignee' },
    });
    const ufm = mkUfm(
      [mkControl({ id: 'incoterms', accessibleName: 'Incoterms', widgetClass: 'button-group' }), mkControl({ id: 'enqType', accessibleName: 'Enquiry Type', widgetClass: 'button-group' }), mkControl({ id: 'consignee', accessibleName: 'Consignee', presence: { kind: 'conditional', activatedBy: [reveal] } })],
      [reveal],
    );
    // Incoterms NOT bound → its literal "EXW" can't be set → missing-activation-path.
    const res = compileRecipe(ufm, [{ column: 'Enquiry Type', controlId: 'enqType' }, { column: 'Consignee', controlId: 'consignee' }], FULL_ENV);
    expect(res.errors.some((e) => e.code === 'missing-activation-path' && e.controlId === 'consignee')).toBe(true);
  });
});

describe('G6 — file upload compiles as an upload step (no longer unsupported)', () => {
  it('a file-upload control → an upload step bound to the file-path column', () => {
    const ufm = mkUfm([mkControl({ id: 'docs', accessibleName: 'Upload supporting documents', widgetClass: 'file-upload' })]);
    const res = compileRecipe(ufm, [{ column: 'Upload_Documents', controlId: 'docs' }], FULL_ENV);
    expect(res.errors).toEqual([]); // NOT rejected as unsupported-widget anymore
    const step = res.steps.find((s) => s.id === 'upload-documents')!;
    expect(step.action).toBe('upload');
    expect(step.bindsTo).toBe('Upload_Documents'); // the record field holding the file path
    expect(step.strategy).toBe('set-input-files');
  });
});

describe('G6 — repeat-group compiles as an iteration step (§1.4)', () => {
  const REPEAT = {
    collection: 'cargo',
    optionColumn: 'Option_no',
    rowColumn: 'Row_no',
    addOption: { primary: 'getByRole:button[name="New Option"]', fallbacks: [] },
    addRow: { primary: 'getByRole:button[name="Add Container"]', fallbacks: [] },
    optionContainer: '[data-field="fcl-option"] > div',
    rowContainer: '[data-row]',
    optionFields: [{ column: 'FCL_Option_Name', locator: { primary: 'getByLabel:Option Name', fallbacks: [] }, action: 'fill' as const }],
    rowFields: [{ column: 'FCL_Container_Type', locator: { primary: 'getByLabel:Container Type', fallbacks: [] }, action: 'combobox' as const, verify: { readBack: 'value' as const, match: 'contains' as const, normalize: 'none' as const } }],
  };

  it('a repeatable-group WITH a learned repeat plan → a repeat-group step bound to the collection', () => {
    const ufm = mkUfm([mkControl({ id: 'cargo', accessibleName: 'Cargo', widgetClass: 'repeatable-group', repeat: REPEAT })]);
    const res = compileRecipe(ufm, [{ column: 'cargo', controlId: 'cargo' }], FULL_ENV);
    expect(res.errors).toEqual([]);
    const step = res.steps.find((s) => s.action === 'repeat-group')!;
    expect(step.bindsTo).toBe('cargo');
    expect(step.repeat?.collection).toBe('cargo');
    expect(step.repeat?.addOption.primary).toContain('New Option');
    expect(step.repeat?.rowFields[0]?.column).toBe('FCL_Container_Type');
  });

  it('a repeatable-group WITHOUT a repeat plan → fail loud (incomplete-widget-contract)', () => {
    const ufm = mkUfm([mkControl({ id: 'cargo', accessibleName: 'Cargo', widgetClass: 'repeatable-group' })]);
    const res = compileRecipe(ufm, [{ column: 'cargo', controlId: 'cargo' }], FULL_ENV);
    expect(res.errors.some((e) => e.code === 'incomplete-widget-contract' && e.controlId === 'cargo')).toBe(true);
  });
});

describe('G6 — data-dependency ordering', () => {
  it('orders source before target (Country before Port) from an orderBefore rule', () => {
    const order = mkRule({ type: 'ordering', predicate: { control: 'country', op: 'set' }, effect: { kind: 'orderBefore', target: 'port', source: 'country' } });
    const ufm = mkUfm([mkControl({ id: 'country', accessibleName: 'Country' }), mkControl({ id: 'port', accessibleName: 'Port', constrainedBy: [order] })], [order]);
    const res = compileRecipe(ufm, [{ column: 'Port', controlId: 'port' }, { column: 'Country', controlId: 'country' }], FULL_ENV);
    expect(res.errors).toEqual([]);
    expect(res.steps.map((s) => s.id)).toEqual(['country', 'port']);
    expect(res.report.ordering).toContainEqual({ before: 'country', after: 'port', reason: `data-dep: rule ${order.id}` });
  });
});

describe('G6 — fail loud (no silent repair), traceable to the UFM', () => {
  it('a column mapped to a control not in the UFM → unknown-binding-target', () => {
    const res = compileRecipe(mkUfm([mkControl({ id: 'name' })]), [{ column: 'X', controlId: 'ghost' }], FULL_ENV);
    expect(res.ok).toBe(false);
    expect(res.errors[0]).toMatchObject({ code: 'unknown-binding-target', column: 'X', controlId: 'ghost' });
  });

  it('a conditional control with no reveal-rule → missing-activation-path', () => {
    const ufm = mkUfm([mkControl({ id: 'ghost', accessibleName: 'Ghost', presence: { kind: 'conditional', activatedBy: [] } })]);
    const res = compileRecipe(ufm, [{ column: 'G', controlId: 'ghost' }], FULL_ENV);
    expect(res.errors.some((e) => e.code === 'missing-activation-path' && e.controlId === 'ghost')).toBe(true);
    expect(res.steps).toEqual([]);
  });

  it('a literal-value trigger that is unbound → missing-activation-path (cannot set a literal)', () => {
    const reveal = mkRule({ predicate: { control: 'mode', op: '==', value: 'Road' }, effect: { kind: 'reveal', target: 'from' } });
    const ufm = mkUfm(
      [mkControl({ id: 'mode', accessibleName: 'Mode', widgetClass: 'button-group' }), mkControl({ id: 'from', accessibleName: 'From', widgetClass: 'async-search-select', verify: { readBack: 'value', match: 'contains', normalize: 'none' }, presence: { kind: 'conditional', activatedBy: [reveal] } })],
      [reveal],
    );
    const res = compileRecipe(ufm, [{ column: 'From', controlId: 'from' }], FULL_ENV); // mode NOT bound
    const err = res.errors.find((e) => e.code === 'missing-activation-path')!;
    expect(err).toBeDefined();
    expect(err.evidence).toContain(reveal.id); // traceable to the rule
  });

  it('a combobox with no verify and no widget contract → incomplete-widget-contract', () => {
    const ufm = mkUfm([mkControl({ id: 'port', accessibleName: 'Port', widgetClass: 'async-search-select' })]);
    const res = compileRecipe(ufm, [{ column: 'Port', controlId: 'port' }], FULL_ENV);
    expect(res.errors.some((e) => e.code === 'incomplete-widget-contract' && e.controlId === 'port')).toBe(true);
  });

  it('a combobox WITH a learned widget contract compiles (verify synthesised as the read-back)', () => {
    const ufm = mkUfm([mkControl({ id: 'port', accessibleName: 'Port', widgetClass: 'async-search-select', widgetContract: { open: 'type', discovery: 'type-to-search', optionContainer: '[role="listbox"]', optionRow: '[role="option"]', select: 'contains', commit: 'click-option', verify: { readBack: 'value', match: 'contains', normalize: 'none' } } })]);
    const res = compileRecipe(ufm, [{ column: 'Port', controlId: 'port' }], FULL_ENV);
    expect(res.errors).toEqual([]);
    const step = res.steps[0]!;
    expect(step.action).toBe('combobox');
    expect(step.verify).toBeDefined();
    expect(step.widgetContract).toBeDefined();
  });

  it('an undrivable widget class → unsupported-widget', () => {
    // 'unknown' has no drivable recipe action (file-upload IS drivable now, via the upload step).
    const res = compileRecipe(mkUfm([mkControl({ id: 'mystery', accessibleName: 'Mystery', widgetClass: 'unknown' })]), [{ column: 'X', controlId: 'mystery' }], FULL_ENV);
    expect(res.errors.some((e) => e.code === 'unsupported-widget' && e.controlId === 'mystery')).toBe(true);
  });

  it('a cyclic ordering constraint → dependency-cycle', () => {
    const ab = mkRule({ type: 'ordering', predicate: { control: 'b', op: 'set' }, effect: { kind: 'orderBefore', target: 'a', source: 'b' } });
    const ba = mkRule({ type: 'ordering', predicate: { control: 'a', op: 'set' }, effect: { kind: 'orderBefore', target: 'b', source: 'a' } });
    const ufm = mkUfm([mkControl({ id: 'a', constrainedBy: [ab] }), mkControl({ id: 'b', constrainedBy: [ba] })], [ab, ba]);
    const res = compileRecipe(ufm, [{ column: 'A', controlId: 'a' }, { column: 'B', controlId: 'b' }], FULL_ENV);
    expect(res.errors.some((e) => e.code === 'dependency-cycle')).toBe(true);
    expect(res.recipe).toBeUndefined();
  });
});

describe('G6 — full-recipe assembly gates + dead-node report', () => {
  const ufm = mkUfm([mkControl({ id: 'name', accessibleName: 'Name' }), mkControl({ id: 'orphan', accessibleName: 'Unused' })]);
  const bindings: Binding[] = [{ column: 'Name', controlId: 'name' }];

  it('missing submit → no-submit-target; the step plan still compiles', () => {
    const res = compileRecipe(ufm, bindings, { successCheck: SUCCESS });
    expect(res.steps.length).toBe(1); // plan is valid
    expect(res.recipe).toBeUndefined();
    expect(res.errors.some((e) => e.code === 'no-submit-target')).toBe(true);
  });
  it('missing successCheck → no-success-check (success is proven, never assumed)', () => {
    const res = compileRecipe(ufm, bindings, { submitLocator: 'getByRole:button' });
    expect(res.errors.some((e) => e.code === 'no-success-check')).toBe(true);
  });
  it('unbound, role-less controls are reported as dropped dead nodes', () => {
    const res = compileRecipe(ufm, bindings, FULL_ENV);
    expect(res.report.droppedDeadNodes).toEqual(['orphan']);
  });
});

describe('G6 — determinism', () => {
  it('same (ufm, bindings, env) → identical result', () => {
    const ufm = mkUfm([mkControl({ id: 'name', accessibleName: 'Name' }), mkControl({ id: 'email', accessibleName: 'Email' })]);
    const b: Binding[] = [{ column: 'Email', controlId: 'email' }, { column: 'Name', controlId: 'name' }];
    expect(compileRecipe(ufm, b, FULL_ENV)).toEqual(compileRecipe(ufm, b, FULL_ENV));
  });
});
