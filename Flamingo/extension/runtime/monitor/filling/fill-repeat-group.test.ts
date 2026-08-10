// fillRepeatGroup is the actual fix for the wrong-row-corruption bug: row/option
// addressing is a 0-based POSITION re-resolved against the LIVE DOM on every
// single operation (never a locator or index frozen at the start of a run).
// The anchor test below proves this directly — it wires "Add Row" to a real
// DOM mutation (as a live portal would) and asserts the SECOND row's fields
// land in the row that mutation actually created, not a stale reference.

import { describe, it, expect, beforeEach } from 'vitest';
import { fillRepeatGroup } from './fill-repeat-group.js';
import type { Step, RepeatPlan } from '../../../../shared/recipe/recipe.js';

function repeatStep(plan: RepeatPlan, overrides: Partial<Step> = {}): Step {
  return {
    id: 'cargo',
    action: 'repeat-group',
    locator: { primary: 'css:#cargo-group', fallbacks: [] },
    idempotent: true,
    required: true,
    inputTier: 'native',
    bindsTo: 'cargo',
    repeat: plan,
    ...overrides,
  } as Step;
}

const basePlan: RepeatPlan = {
  collection: 'cargo',
  optionColumn: 'Option_no',
  rowColumn: 'Row_no',
  addOption: { primary: '#add-option', fallbacks: [] },
  addRow: { primary: '.add-row', fallbacks: [] },
  optionContainer: '.option',
  rowContainer: '.row',
  optionFields: [],
  rowFields: [
    { column: 'Mode', locator: { primary: '.mode', fallbacks: [] }, action: 'select' },
    { column: 'Hazardous', locator: { primary: '.hazardous', fallbacks: [] }, action: 'check' },
  ],
};

beforeEach(() => {
  document.body.innerHTML = `
    <form id="ready">
      <div class="option">
        <div class="row">
          <select class="mode"><option value="sea">Sea</option><option value="air">Air</option></select>
          <input type="checkbox" class="hazardous" />
        </div>
        <button class="add-row">Add Row</button>
      </div>
      <button id="add-option">Add Option</button>
    </form>
  `;
  // Simulate the real portal: clicking "Add Row" actually renders a new row —
  // the anchor test below depends on this being a REAL DOM mutation, not a
  // pre-seeded fixture, to prove live re-resolution. Listens for `mousedown`,
  // not `click`: synthClickElement dispatches a real `click` AND separately
  // calls `.click()`, so `click` fires twice per logical activation — `mousedown`
  // is the one event in its sequence that fires exactly once.
  document.querySelector('.add-row')!.addEventListener('mousedown', () => {
    const option = document.querySelector('.option')!;
    const template = option.querySelector('.row')!;
    option.insertBefore(template.cloneNode(true), option.querySelector('.add-row'));
  });
});

describe('fillRepeatGroup — single row, no add-row needed', () => {
  it('fills the pre-rendered first row directly', () => {
    const record = { cargo: [{ Option_no: '1', Row_no: '1', Mode: 'Air', Hazardous: 'true' }] };
    const results = fillRepeatGroup(repeatStep(basePlan), record);
    expect(results.every((r) => r.ok)).toBe(true);
    expect((document.querySelector('.mode') as HTMLSelectElement).value).toBe('air');
    expect((document.querySelector('.hazardous') as HTMLInputElement).checked).toBe(true);
  });
});

describe('fillRepeatGroup — the anchor test: live re-resolution across an add-row mutation', () => {
  it('fills row 2 into the row the add-row click ACTUALLY created, not a cached reference', () => {
    const record = {
      cargo: [
        { Option_no: '1', Row_no: '1', Mode: 'Air', Hazardous: 'true' },
        { Option_no: '1', Row_no: '2', Mode: 'Sea', Hazardous: 'false' },
      ],
    };
    const results = fillRepeatGroup(repeatStep(basePlan), record);
    expect(results.every((r) => r.ok)).toBe(true);

    const rows = document.querySelectorAll('.row');
    expect(rows.length).toBe(2); // add-row actually fired once
    expect((rows[0]!.querySelector('.mode') as HTMLSelectElement).value).toBe('air');
    expect((rows[0]!.querySelector('.hazardous') as HTMLInputElement).checked).toBe(true);
    // Row 2's values landed in the SECOND (newly-created) row, not overwriting row 1.
    expect((rows[1]!.querySelector('.mode') as HTMLSelectElement).value).toBe('sea');
    expect((rows[1]!.querySelector('.hazardous') as HTMLInputElement).checked).toBe(false);
  });

  it('handles three rows — two add-row clicks, each targeting the option that owns them', () => {
    const record = {
      cargo: [
        { Option_no: '1', Row_no: '1', Mode: 'Air', Hazardous: 'true' },
        { Option_no: '1', Row_no: '2', Mode: 'Sea', Hazardous: 'false' },
        { Option_no: '1', Row_no: '3', Mode: 'Air', Hazardous: 'false' },
      ],
    };
    fillRepeatGroup(repeatStep(basePlan), record);
    const rows = document.querySelectorAll('.row');
    expect(rows.length).toBe(3);
    expect((rows[2]!.querySelector('.mode') as HTMLSelectElement).value).toBe('air');
  });
});

describe('fillRepeatGroup — multiple options', () => {
  it('clicks add-option before filling a second option, and scopes fields to their own option', () => {
    document.getElementById('add-option')!.addEventListener('mousedown', () => {
      const first = document.querySelector('.option')!;
      document.getElementById('ready')!.insertBefore(first.cloneNode(true), document.getElementById('add-option'));
    });
    const record = {
      cargo: [
        { Option_no: '1', Row_no: '1', Mode: 'Air', Hazardous: 'true' },
        { Option_no: '2', Row_no: '1', Mode: 'Sea', Hazardous: 'false' },
      ],
    };
    const results = fillRepeatGroup(repeatStep(basePlan), record);
    expect(results.every((r) => r.ok)).toBe(true);
    const options = document.querySelectorAll('.option');
    expect(options.length).toBe(2);
    expect((options[0]!.querySelector('.mode') as HTMLSelectElement).value).toBe('air');
    expect((options[1]!.querySelector('.mode') as HTMLSelectElement).value).toBe('sea');
  });
});

describe('fillRepeatGroup — fields needing trusted input fail loud, never silently skipped or unscoped', () => {
  it('reports a fill-action row field as unsupported rather than touching the DOM unscoped', () => {
    const plan: RepeatPlan = {
      ...basePlan,
      rowFields: [{ column: 'Description', locator: { primary: '.desc', fallbacks: [] }, action: 'fill' }],
    };
    document.querySelector('.row')!.insertAdjacentHTML('beforeend', '<input class="desc" />');
    const record = { cargo: [{ Option_no: '1', Row_no: '1', Description: 'Steel coils' }] };
    const results = fillRepeatGroup(repeatStep(plan), record);
    expect(results[0]).toMatchObject({ ok: false, note: expect.stringMatching(/trusted input/i) });
    expect((document.querySelector('.desc') as HTMLInputElement).value).toBe('');
  });
});

describe('fillRepeatGroup — edge cases', () => {
  it('is a no-op success when the collection is empty', () => {
    const results = fillRepeatGroup(repeatStep(basePlan), { cargo: [] });
    expect(results).toEqual([{ id: 'cargo', action: 'repeat-group', ok: true, note: 'no rows in collection — nothing to fill' }]);
  });

  it('fails loud when the record has no such collection', () => {
    const results = fillRepeatGroup(repeatStep(basePlan), {});
    expect(results[0]).toMatchObject({ ok: false, note: expect.stringContaining('no data collection') });
  });

  it('fails loud when a row container cannot be resolved', () => {
    document.body.innerHTML = '<form id="ready"></form>'; // no .option/.row at all
    const results = fillRepeatGroup(repeatStep(basePlan), { cargo: [{ Option_no: '1', Row_no: '1', Mode: 'Air' }] });
    expect(results[0]).toMatchObject({ ok: false, note: expect.stringContaining('container not found') });
  });
});
