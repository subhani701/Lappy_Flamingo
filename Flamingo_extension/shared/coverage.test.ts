// findLocatorIssues attaches a structured `detail.code` alongside its
// free-text `reason` — a depth-exceeded field, an unsupported widget, and a
// duplicate locator used to all look identical in a flat reason string; the
// code lets a reviewer UI (or any other consumer) group and remediate them
// differently.

import { describe, it, expect } from 'vitest';
import { findLocatorIssues, assembleRepeatGroups, type DetectedRepeatGroupInput } from './coverage.js';
import type { Step } from './recipe.js';
import type { RawControl } from './form-model.js';

function step(id: string, primary: string): Step {
  return {
    id,
    bindsTo: id,
    locator: { primary, fallbacks: [] },
    action: 'fill',
    idempotent: true,
    required: true,
    inputTier: 'native',
  } as Step;
}

describe('findLocatorIssues — structured detail codes', () => {
  it('tags a bare, name-less role locator as degenerate-locator', () => {
    const [issue] = findLocatorIssues([step('a', 'getByRole:textbox')]);
    expect(issue?.detail?.code).toBe('degenerate-locator');
  });

  it('tags two steps sharing one primary as duplicate-locator', () => {
    const issues = findLocatorIssues([step('a', 'getByLabel:Category'), step('b', 'getByLabel:Category')]);
    expect(issues).toHaveLength(2);
    for (const issue of issues) expect(issue.detail?.code).toBe('duplicate-locator');
  });

  it('prefers degenerate-locator when a locator is BOTH degenerate and duplicated', () => {
    const issues = findLocatorIssues([step('a', 'getByRole:textbox'), step('b', 'getByRole:textbox')]);
    for (const issue of issues) {
      expect(issue.reason).toContain('degenerate locator');
      expect(issue.reason).toContain('duplicate locator');
      expect(issue.detail?.code).toBe('degenerate-locator');
    }
  });

  it('produces no issue, and no detail, for a clean, unique, named locator', () => {
    expect(findLocatorIssues([step('a', 'getByLabel:Name')])).toEqual([]);
  });
});

// assembleRepeatGroups() — the coverage-layer counterpart of assembleSteps(),
// for repeated-row structures (capture.ts's detectRepeatGroups()).
describe('assembleRepeatGroups', () => {
  function field(name: string, over: Partial<RawControl> = {}): RawControl {
    return { tag: 'input', accessibleName: name, locator: `getByLabel:${name}`, locatorFallbacks: [], ...over };
  }
  function group(over: Partial<DetectedRepeatGroupInput> = {}): DetectedRepeatGroupInput {
    return {
      rowLocator: 'css:table.line-items tbody tr',
      rowCount: 3,
      groupName: 'Line Items',
      fields: [field('Qty'), field('Description')],
      ...over,
    };
  }

  describe('self-schema mode (no CSV)', () => {
    it('builds a RepeatGroup with an identity-derived bindsToArray and per-field bindsTo', () => {
      const { repeatGroups, skipped, pendingFields } = assembleRepeatGroups([group()]);
      expect(skipped).toEqual([]);
      expect(pendingFields).toEqual([]);
      expect(repeatGroups).toHaveLength(1);
      const g = repeatGroups[0]!;
      expect(g.id).toBe('line-items');
      expect(g.bindsToArray).toBe('line-items');
      expect(g.rowLocator).toEqual({ primary: 'css:table.line-items tbody tr', fallbacks: [] });
      expect(g.fields.map((f) => f.bindsTo).sort()).toEqual(['description', 'qty']);
    });

    it('gives every field a row-relative locator carried through unchanged from the detected control', () => {
      const { repeatGroups } = assembleRepeatGroups([group()]);
      const qty = repeatGroups[0]!.fields.find((f) => f.bindsTo === 'qty')!;
      expect(qty.locator).toEqual({ primary: 'getByLabel:Qty', fallbacks: [] });
      expect(qty.action).toBe('fill');
    });

    it('disambiguates two groups that would otherwise collide on the same slugged id', () => {
      const { repeatGroups } = assembleRepeatGroups([group(), group({ rowLocator: 'css:table.other tbody tr' })]);
      expect(repeatGroups).toHaveLength(2);
      expect(repeatGroups.map((g) => g.id)).toEqual(['line-items', 'line-items-2']);
    });

    it('skips a field classified with an action fillRepeatGroup cannot yet drive, reporting it as pending rather than including it to fail every replay', () => {
      // A checkbox classifies to action "check" — not in REPEATABLE_ACTIONS.
      const { repeatGroups, pendingFields } = assembleRepeatGroups([
        group({ fields: [field('Qty'), field('Include', { tag: 'input', type: 'checkbox' })] }),
      ]);
      expect(repeatGroups[0]!.fields.map((f) => f.bindsTo)).toEqual(['qty']);
      expect(pendingFields).toEqual([{ groupName: 'Line Items', column: 'Include', reason: 'action "check" is not yet supported inside a repeat group' }]);
    });

    it('skips an unsupported widget field, reporting it as pending', () => {
      const { repeatGroups, pendingFields } = assembleRepeatGroups([
        group({ fields: [field('Qty'), field('Sig', { tag: 'canvas' })] }),
      ]);
      expect(repeatGroups[0]!.fields.map((f) => f.bindsTo)).toEqual(['qty']);
      expect(pendingFields).toHaveLength(1);
      expect(pendingFields[0]!.detail?.code).toBe('unsupported-widget');
    });

    it('reports a whole group as skipped when every field is undrivable', () => {
      const { repeatGroups, skipped } = assembleRepeatGroups([group({ fields: [field('Sig', { tag: 'canvas' })] })]);
      expect(repeatGroups).toEqual([]);
      expect(skipped).toEqual([{ groupName: 'Line Items', reason: 'no field in this group could be bound to a drivable, repeat-group-supported control' }]);
    });

    it('sets a combobox field\'s verify contract, matching classifyControl\'s own rule', () => {
      const { repeatGroups } = assembleRepeatGroups([
        group({ fields: [field('Port', { placeholder: 'Search ports…' })] }),
      ]);
      const f = repeatGroups[0]!.fields[0]!;
      expect(f.action).toBe('combobox');
      expect(f.verify).toBeDefined();
    });
  });

  describe('bind mode (CSV supplied)', () => {
    it('matches a detected group against a LineItemN_Field-style CSV column group', () => {
      const recordColumns = ['Consignee', 'LineItem1_Qty', 'LineItem1_Description', 'LineItem2_Qty', 'LineItem2_Description'];
      const { repeatGroups, skipped } = assembleRepeatGroups([group()], { recordColumns });
      expect(skipped).toEqual([]);
      const g = repeatGroups[0]!;
      expect(g.bindsToArray).toBe('LineItem');
      expect(g.fields.map((f) => f.bindsTo).sort()).toEqual(['Description', 'Qty']);
    });

    it('skips a group with no matching CSV column group at all', () => {
      const recordColumns = ['Consignee', 'POL', 'POD'];
      const { repeatGroups, skipped } = assembleRepeatGroups([group()], { recordColumns });
      expect(repeatGroups).toEqual([]);
      expect(skipped).toHaveLength(1);
      expect(skipped[0]!.reason).toMatch(/no matching CSV repeated-column group/);
    });

    it('leaves out a field with no counterpart in the matched CSV group rather than force-mapping it', () => {
      const recordColumns = ['LineItem1_Qty', 'LineItem2_Qty']; // no "Description" column at all
      const { repeatGroups } = assembleRepeatGroups([group()], { recordColumns });
      expect(repeatGroups[0]!.fields.map((f) => f.bindsTo)).toEqual(['Qty']);
    });

    it('matches column names case-insensitively', () => {
      const recordColumns = ['LineItem1_QTY', 'LineItem2_qty'];
      const { repeatGroups } = assembleRepeatGroups([group({ fields: [field('Qty')] })], { recordColumns });
      expect(repeatGroups[0]!.fields[0]!.bindsTo).toBe('QTY'); // preserves the CSV's own exact casing
    });
  });
});
