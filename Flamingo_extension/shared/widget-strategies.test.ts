// fillRepeatGroup is the runtime half of the RepeatGroup fix for the
// wrong-row-corruption bug (see recipe.ts's "Repeat groups" section): every
// field write below must carry the correct rowIndex, re-resolved live by the
// transport on every call — never a cached/frozen row handle. These tests
// exercise that contract against a fake, transport-agnostic DomBridge (no
// real DOM, no messaging) so the ROW-ADDRESSING LOGIC is proven independent
// of either consumer (extension messaging, runner CDP).

import { describe, it, expect, vi } from 'vitest';
import { draftRecipeSchema, type RepeatGroup, type Step } from './recipe.js';
import { fillRepeatGroup, runSelectByClickStrategy, domSyntheticInput, type DomBridge, type RowScope } from './widget-strategies.js';

function validDraft() {
  return {
    portalId: 'acme',
    entryUrl: '',
    readySelector: 'css:form#enquiry',
    steps: [{ id: 'pol', bindsTo: 'POL', locator: { primary: 'getByLabel:POL', fallbacks: [] }, action: 'fill', idempotent: true }],
    submit: { locator: { primary: 'getByRole:button[name=Submit]', fallbacks: [] }, idempotent: false },
  };
}

function repeatField(extra: Record<string, unknown> = {}) {
  return {
    id: 'qty',
    bindsTo: 'qty',
    locator: { primary: 'getByLabel:Qty', fallbacks: [] },
    action: 'fill',
    idempotent: true,
    ...extra,
  };
}

function repeatGroup(extra: Record<string, unknown> = {}): RepeatGroup {
  const draft = {
    ...validDraft(),
    repeatGroups: [
      {
        id: 'line-items',
        rowLocator: { primary: 'css:table.line-items tbody tr', fallbacks: [] },
        bindsToArray: 'lineItems',
        fields: [repeatField()],
        ...extra,
      },
    ],
  };
  return draftRecipeSchema.parse(draft).repeatGroups[0]!;
}

// A fake DomBridge: no real DOM, just enough behavior for runFillStrategy to
// commit. `lastTyped` stands in for "what the page currently holds" — set by
// syntheticType, read back by readControl — since a real page isn't involved.
function fakeDom(overrides: Partial<DomBridge> = {}): DomBridge {
  let lastTyped = '';
  return {
    rectOf: vi.fn().mockResolvedValue(null),
    optionRect: vi.fn().mockResolvedValue(null),
    clickOption: vi.fn().mockResolvedValue(false),
    setMultiSelect: vi.fn().mockResolvedValue(false),
    clearControl: vi.fn().mockResolvedValue(true),
    controlPoint: vi.fn().mockResolvedValue({ x: 1, y: 1 }),
    readControl: vi.fn().mockImplementation(async () => ({ value: lastTyped, text: '' })),
    focusedInScope: vi.fn().mockResolvedValue(true),
    focusControl: vi.fn().mockResolvedValue(true),
    selectOptionPoint: vi.fn().mockResolvedValue({ x: 1, y: 1 }),
    readSelected: vi.fn().mockResolvedValue({ value: '', text: '' }),
    syntheticClickAt: vi.fn().mockResolvedValue(true),
    syntheticType: vi.fn().mockImplementation(async (text: string) => {
      lastTyped = text;
      return true;
    }),
    syntheticKey: vi.fn().mockResolvedValue(true),
    countRowContainers: vi.fn().mockResolvedValue(3),
    ...overrides,
  };
}

const wait = async (): Promise<void> => {};

describe('fillRepeatGroup', () => {
  it('fills every row against its own slice of record[bindsToArray], each write scoped to the correct rowIndex', async () => {
    const dom = fakeDom();
    const group = repeatGroup();
    const record = { lineItems: [{ qty: 'A' }, { qty: 'B' }, { qty: 'C' }] };

    const results = await fillRepeatGroup(group, record, { trusted: null, dom, wait });

    expect(results).toEqual([
      { id: 'line-items[0].qty', action: 'fill', ok: true, value: 'A', note: undefined },
      { id: 'line-items[1].qty', action: 'fill', ok: true, value: 'B', note: undefined },
      { id: 'line-items[2].qty', action: 'fill', ok: true, value: 'C', note: undefined },
    ]);

    // Every dom.controlPoint call for the field carried the row it belongs to —
    // this IS the fix: row identity travels with every single call, never cached.
    const scopes = (dom.controlPoint as ReturnType<typeof vi.fn>).mock.calls.map((c: unknown[]) => (c[1] as RowScope).rowIndex);
    expect(scopes).toEqual([0, 1, 2]);
  });

  it('never fills more rows than currently exist on the page, even if the record supplies more', async () => {
    const dom = fakeDom({ countRowContainers: vi.fn().mockResolvedValue(1) });
    const group = repeatGroup();
    const record = { lineItems: [{ qty: 'A' }, { qty: 'B' }, { qty: 'C' }] };

    const results = await fillRepeatGroup(group, record, { trusted: null, dom, wait });

    expect(results).toHaveLength(1);
    expect(results[0]!.id).toBe('line-items[0].qty');
  });

  it('never fills more rows than maxRows, even if more rows exist and the record supplies more', async () => {
    const dom = fakeDom({ countRowContainers: vi.fn().mockResolvedValue(5) });
    const group = repeatGroup({ maxRows: 2 });
    const record = { lineItems: [{ qty: 'A' }, { qty: 'B' }, { qty: 'C' }, { qty: 'D' }] };

    const results = await fillRepeatGroup(group, record, { trusted: null, dom, wait });

    expect(results.map((r) => r.id)).toEqual(['line-items[0].qty', 'line-items[1].qty']);
  });

  it('returns nothing when the record has no rows for this group', async () => {
    const dom = fakeDom();
    const group = repeatGroup();
    expect(await fillRepeatGroup(group, {}, { trusted: null, dom, wait })).toEqual([]);
    expect(await fillRepeatGroup(group, { lineItems: [] }, { trusted: null, dom, wait })).toEqual([]);
  });

  it('a row missing the bound key fills as an empty (no-op) value, exactly like a flat step would', async () => {
    const dom = fakeDom({ countRowContainers: vi.fn().mockResolvedValue(1) });
    const group = repeatGroup();
    const record = { lineItems: [{}] }; // row has no `qty` key at all

    const results = await fillRepeatGroup(group, record, { trusted: null, dom, wait });
    expect(results[0]).toMatchObject({ id: 'line-items[0].qty', ok: true, value: '' });
  });

  it('reports an unsupported action inside a row template instead of mishandling it', async () => {
    const dom = fakeDom({ countRowContainers: vi.fn().mockResolvedValue(1) });
    const group = repeatGroup({ fields: [repeatField({ action: 'click', bindsTo: undefined, idempotent: true })] });
    const record = { lineItems: [{ qty: 'A' }] };

    const results = await fillRepeatGroup(group, record, { trusted: null, dom, wait });
    expect(results[0]).toMatchObject({ ok: false, note: 'action "click" is not yet supported inside a repeat group' });
  });

  it('clicks addRowTrigger exactly enough times to reach the wanted row count, polling for growth each time', async () => {
    let containerCount = 1;
    const dom = fakeDom({
      controlPoint: vi.fn().mockImplementation(async (primary: string) => {
        if (primary === 'css:.add-row') containerCount++;
        return { x: 1, y: 1 };
      }),
      countRowContainers: vi.fn().mockImplementation(async () => containerCount),
    });
    const group = repeatGroup({ addRowTrigger: { locator: { primary: 'css:.add-row', fallbacks: [] }, action: 'click', maxWaitMs: 500 } });
    const record = { lineItems: [{ qty: 'A' }, { qty: 'B' }, { qty: 'C' }] };

    const results = await fillRepeatGroup(group, record, { trusted: null, dom, wait });

    const addRowClicks = (dom.controlPoint as ReturnType<typeof vi.fn>).mock.calls.filter((c: unknown[]) => c[0] === 'css:.add-row');
    expect(addRowClicks).toHaveLength(2); // 1 -> 3 rows needs two clicks
    expect(results.map((r) => r.id)).toEqual(['line-items[0].qty', 'line-items[1].qty', 'line-items[2].qty']);
  });

  it('gives up and reports a failure when addRowTrigger is clicked but the row count never grows', async () => {
    const dom = fakeDom({ countRowContainers: vi.fn().mockResolvedValue(1) }); // never grows
    const group = repeatGroup({ addRowTrigger: { locator: { primary: 'css:.add-row', fallbacks: [] }, action: 'click', maxWaitMs: 30 } });
    const record = { lineItems: [{ qty: 'A' }, { qty: 'B' }] };

    const results = await fillRepeatGroup(group, record, { trusted: null, dom, wait });

    expect(results[0]).toMatchObject({ id: 'line-items[add-row]', ok: false });
    expect(results[0]!.note).toMatch(/row count did not grow/);
    // Stops after the failed attempt — still fills whatever rows DO exist (1).
    expect(results).toHaveLength(2);
    expect(results[1]!.id).toBe('line-items[0].qty');
  });
});

// select-by-click's real-option fallback — the button-group/tile-group
// counterpart to combobox's pickAnyOnMiss (see io.pickAnyOnMiss's own doc
// comment). Confirmed missing via direct code reading, not a guess: unlike
// runComboboxStrategy, this strategy used to just fail outright on a miss.
describe('runSelectByClickStrategy — real-option fallback on a miss', () => {
  const step = {
    id: 'mode',
    bindsTo: 'mode',
    locator: { primary: 'getByLabel:Mode', fallbacks: [] },
    action: 'select-by-click',
    idempotent: true,
    required: true,
    inputTier: 'native',
  } as Step;

  it('fails honestly when pickAnyOnMiss is NOT set (a real operator fill) — never silently substitutes a value', async () => {
    const dom = fakeDom({ selectOptionPoint: vi.fn().mockResolvedValue(null), selectAnyOptionPoint: vi.fn().mockResolvedValue({ x: 9, y: 9 }) });
    const io = { input: domSyntheticInput(dom), dom, wait };

    const result = await runSelectByClickStrategy(step, 'Nonexistent', io);

    expect(result).toEqual({ ok: false, note: 'no option matched the value', actual: '' });
    expect(dom.selectAnyOptionPoint).not.toHaveBeenCalled();
  });

  it('picks a real option when pickAnyOnMiss IS set (design-time dry-run) and the intended value matches nothing', async () => {
    const dom = fakeDom({
      selectOptionPoint: vi.fn().mockResolvedValue(null),
      selectAnyOptionPoint: vi.fn().mockResolvedValue({ x: 9, y: 9 }),
      readSelected: vi.fn().mockResolvedValue({ value: 'Road', text: 'Road' }),
    });
    const io = { input: domSyntheticInput(dom), dom, wait, pickAnyOnMiss: true };

    const result = await runSelectByClickStrategy(step, 'Nonexistent', io);

    expect(result.ok).toBe(true);
    expect(result.actual).toBe('Road');
    expect(result.note).toMatch(/picked a real option/);
  });

  it('still fails honestly if pickAnyOnMiss is set but the group has no options at all', async () => {
    const dom = fakeDom({ selectOptionPoint: vi.fn().mockResolvedValue(null), selectAnyOptionPoint: vi.fn().mockResolvedValue(null) });
    const io = { input: domSyntheticInput(dom), dom, wait, pickAnyOnMiss: true };

    const result = await runSelectByClickStrategy(step, 'Nonexistent', io);

    expect(result.ok).toBe(false);
  });
});
