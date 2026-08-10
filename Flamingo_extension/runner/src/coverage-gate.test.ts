// F2 — coverage is a QUALITY gate, not just a mapping counter. The regression:
// a draft where every column "maps" but some steps share the invalid getByRole:input
// scored 100% PASS while the draft was unbuildable. A step with a degenerate or
// duplicate primary must count as NOT covered and FAIL the gate.
import { describe, it, expect } from 'vitest';
import { computeCoverage, findLocatorIssues, assembleSteps, type MappingResult } from '../../shared/coverage.js';
import type { Step } from '../../shared/recipe.js';
import type { IdentifiedControl } from '../../shared/form-model.js';

function step(id: string, bindsTo: string, primary: string): Step {
  return { id, bindsTo, locator: { primary, fallbacks: [] }, action: 'fill', idempotent: true, required: true, inputTier: 'native' } as Step;
}
const ctrl = (id: string): IdentifiedControl => ({ id, accessibleName: id, widgetClass: 'text' } as unknown as IdentifiedControl);

describe('F2 — findLocatorIssues', () => {
  it('flags a degenerate primary', () => {
    const issues = findLocatorIssues([step('email', 'Email', 'getByRole:input')]);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.reason).toContain('degenerate');
  });
  it('flags BOTH steps sharing a primary as duplicate', () => {
    const issues = findLocatorIssues([step('pol', 'POL', 'input[placeholder="Country, Port"]'), step('pod', 'POD', 'input[placeholder="Country, Port"]')]);
    expect(issues.map((i) => i.stepId).sort()).toEqual(['pod', 'pol']);
    for (const i of issues) expect(i.reason).toContain('duplicate');
  });
  it('a degenerate AND duplicate primary reports both reasons', () => {
    const issues = findLocatorIssues([step('a', 'A', 'getByRole:input'), step('b', 'B', 'getByRole:input')]);
    expect(issues[0]!.reason).toContain('degenerate');
    expect(issues[0]!.reason).toContain('duplicate');
  });
  it('clean unique locators → no issues', () => {
    const issues = findLocatorIssues([step('a', 'A', 'getByLabel:Email'), step('b', 'B', 'input[placeholder="Phone"]')]);
    expect(issues).toEqual([]);
  });
});

describe('F2 — the false 100% is now a FAIL', () => {
  const columns = ['Name', 'Email', 'Phone'];
  const controls = [ctrl('c1'), ctrl('c2'), ctrl('c3')];
  const mapping: MappingResult = {
    mappings: [
      { column: 'Name', controlId: 'c1' },
      { column: 'Email', controlId: 'c2' },
      { column: 'Phone', controlId: 'c3' },
    ],
    unmatched: [],
  };
  // Email + Phone both collapsed onto getByRole:input (the real Create Contact bug).
  const steps = [step('name', 'Name', 'getByLabel:Contact Name'), step('email', 'Email', 'getByRole:input'), step('phone', 'Phone', 'getByRole:input')];
  const c = computeCoverage(columns, controls, mapping, steps, []);

  it('does NOT pass despite every column being mapped', () => {
    expect(c.passed).toBe(false);
  });
  it('names the offending columns/steps', () => {
    expect(c.locatorIssues.map((i) => i.column).sort()).toEqual(['Email', 'Phone']);
  });
  it('counts only the cleanly-mapped column, so the % is honest', () => {
    expect(c.mappedColumns).toBe(1); // only Name
    expect(c.coveragePct).toBeCloseTo(1 / 3);
  });
  it('the bad columns are still ACCOUNTED (not reported as silent drops)', () => {
    expect(c.problems.some((p) => p.includes('SILENT DROP'))).toBe(false);
  });
});

describe('F2 — a clean draft still passes', () => {
  const columns = ['Name', 'Email', 'Phone'];
  const controls = [ctrl('c1'), ctrl('c2'), ctrl('c3')];
  const mapping: MappingResult = {
    mappings: [
      { column: 'Name', controlId: 'c1' },
      { column: 'Email', controlId: 'c2' },
      { column: 'Phone', controlId: 'c3' },
    ],
    unmatched: [],
  };
  const steps = [
    step('name', 'Name', 'getByLabel:Contact Name'),
    step('email', 'Email', 'input[placeholder="Enter email address"]'),
    step('phone', 'Phone', 'input[placeholder="Enter phone number"]'),
  ];
  const c = computeCoverage(columns, controls, mapping, steps, []);

  it('passes with no locator issues', () => {
    expect(c.locatorIssues).toEqual([]);
    expect(c.passed).toBe(true);
    expect(c.mappedColumns).toBe(3);
    expect(c.coveragePct).toBe(1);
  });
});

describe('F4b — activation-step injection', () => {
  const withAct = (id: string, name: string, primary: string, activationPath?: unknown): IdentifiedControl =>
    ({ id, accessibleName: name, widgetClass: 'text', locator: primary, locatorFallbacks: [], strategy: { action: 'fill', inputTier: 'native', supported: true }, activationPath } as unknown as IdentifiedControl);

  const addEmail = [{ control: 'add-email', equals: 'added', kind: 'add-row', triggerLocator: '[aria-label="add-email"]' }];
  const controls = [
    withAct('c1', 'Contact Name', 'getByLabel:Contact Name'),
    withAct('c2', 'Email Type', '[class*="popover-container-emails_0_email_type_id"] input', addEmail),
    withAct('c3', 'Email', 'input[placeholder="Enter email address"]', addEmail),
  ];
  const mappings = [
    { column: 'Contact_Name', controlId: 'c1' },
    { column: 'Email_Type', controlId: 'c2' },
    { column: 'Email', controlId: 'c3' },
  ];
  const { steps } = assembleSteps(mappings, controls);

  it('emits exactly ONE click step for the shared trigger', () => {
    const clicks = steps.filter((s) => s.action === 'click');
    expect(clicks).toHaveLength(1);
    expect(clicks[0]!.locator.primary).toBe('[aria-label="add-email"]');
    expect(clicks[0]!.bindsTo).toBeUndefined();
    expect(clicks[0]!.idempotent).toBe(false); // never auto-heal a state-mutating click
  });
  it('the click precedes the fields it reveals', () => {
    const ids = steps.map((s) => s.id);
    const click = ids.findIndex((i) => i.startsWith('open-add-email'));
    expect(click).toBeLessThan(ids.indexOf('email-type'));
    expect(click).toBeLessThan(ids.indexOf('email'));
  });
  it('conditional fields are required:false; the base field stays required:true', () => {
    expect(steps.find((s) => s.bindsTo === 'Email_Type')!.required).toBe(false);
    expect(steps.find((s) => s.bindsTo === 'Email')!.required).toBe(false);
    expect(steps.find((s) => s.bindsTo === 'Contact_Name')!.required).toBe(true);
  });
});
