// getRecord() is where a CSV row becomes "the record" a fill actually runs
// against — the one place LineItem1_Qty/LineItem2_Qty-style repeated-column
// headers need folding into the nested array shape a RepeatGroup's
// bindsToArray expects (shared/repeat-record.ts). Runs against a real temp
// directory standing in for portals/ — same PORTALS_DIR-before-first-import
// pattern as proposal-store.test.ts, since config.portalsDir is read once at
// module load.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

let dir: string;
let records: typeof import('./records.js');

const RECIPE = {
  portalId: 'acme',
  version: 1,
  createdBy: 'human',
  createdAt: '2026-07-24T00:00:00Z',
  entryUrl: '',
  readySelector: 'css:form',
  steps: [
    { id: 'consignee', bindsTo: 'Consignee', locator: { primary: 'getByLabel:Consignee', fallbacks: [] }, action: 'fill', idempotent: true, required: true, inputTier: 'native' },
  ],
  submit: { locator: { primary: 'getByRole:button[name=Submit]', fallbacks: [] }, idempotent: false },
  successCheck: { confirmationRegex: '^.+$', readFrom: 'css:.ok', mustContainText: [], errorMarkers: [] },
  healingPolicy: { autoHealActions: ['fill'], neverAutoHeal: ['submit'], minConfidence: 0.8, retryBudget: 2 },
};

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'records-test-'));
  mkdirSync(path.join(dir, 'acme', 'recipes'), { recursive: true });
  mkdirSync(path.join(dir, 'acme', 'data'), { recursive: true });
  writeFileSync(path.join(dir, 'acme', 'recipes', 'enquiry.json'), JSON.stringify(RECIPE));
  writeFileSync(
    path.join(dir, 'acme', 'data', 'enquiry.csv'),
    'Consignee,LineItem1_Qty,LineItem1_Desc,LineItem2_Qty,LineItem2_Desc\n' +
      'Acme Corp,10,Steel pipes,5,Copper wire\n',
  );
  process.env['PORTALS_DIR'] = dir;
  records = await import('./records.js');
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env['PORTALS_DIR'];
});

describe('getRecord', () => {
  it('folds LineItemN_Field columns into a nested array, leaving flat columns untouched', async () => {
    const list = await records.listRecords('acme', 'enquiry');
    expect(list).toHaveLength(1);

    const record = await records.getRecord('acme', 'enquiry', list[0]!.recordId);
    expect(record).toEqual({
      Consignee: 'Acme Corp',
      LineItem: [
        { Qty: '10', Desc: 'Steel pipes' },
        { Qty: '5', Desc: 'Copper wire' },
      ],
    });
  });

  it('returns null for an unknown recordId', async () => {
    expect(await records.getRecord('acme', 'enquiry', 'nope')).toBeNull();
  });
});
