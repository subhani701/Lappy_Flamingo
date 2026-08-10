import { describe, it, expect, vi } from 'vitest';
import type { RawControl } from '../../../shared/form-model.js';
import type { DomBridge } from '../../../shared/widget-strategies.js';
import type { LearnBridge, FormMeta } from '../messaging/learn-bridge.js';
import { exploreReveals, redactValue, type LearnDom } from './orchestrator.js';

// A fake DomBridge — every method the exploration loop can reach through
// `dom`, stubbed to a harmless default. Tests override only what matters.
function fakeDom(overrides: Partial<LearnDom> = {}): LearnDom {
  return {
    rectOf: vi.fn().mockResolvedValue(null),
    optionRect: vi.fn().mockResolvedValue(null),
    clickOption: vi.fn().mockResolvedValue(false),
    pickFirstOption: vi.fn().mockResolvedValue(''),
    clearControl: vi.fn().mockResolvedValue(true),
    controlPoint: vi.fn().mockResolvedValue({ x: 1, y: 1 }),
    readControl: vi.fn().mockResolvedValue({ value: '', text: '' }),
    focusedInScope: vi.fn().mockResolvedValue(true),
    focusControl: vi.fn().mockResolvedValue(true),
    selectOptionPoint: vi.fn().mockResolvedValue(null),
    readSelected: vi.fn().mockResolvedValue({ value: '', text: '' }),
    syntheticClickAt: vi.fn().mockResolvedValue(true),
    syntheticType: vi.fn().mockResolvedValue(true),
    syntheticKey: vi.fn().mockResolvedValue(true),
    setNativeSelect: vi.fn().mockResolvedValue(true),
    clickLocator: vi.fn().mockResolvedValue(true),
    countRowContainers: vi.fn().mockResolvedValue(0),
    ...overrides,
  };
}

// A non-trivial baseline capture — exploreReveals's "did the form collapse"
// guard compares every later capture's length against half of this baseline,
// so an empty baseline would make EVERY subsequent call look like a
// collapse. Four stable, unrelated controls avoids that entirely.
const BASELINE: RawControl[] = [
  { tag: 'input', accessibleName: 'A', locator: 'getByLabel:A' },
  { tag: 'input', accessibleName: 'B', locator: 'getByLabel:B' },
  { tag: 'input', accessibleName: 'C', locator: 'getByLabel:C' },
  { tag: 'input', accessibleName: 'D', locator: 'getByLabel:D' },
];

// A fake LearnBridge — every capture/exploration message the loop can send,
// stubbed to "nothing here" by default.
function fakeBridge(overrides: Partial<LearnBridge> = {}): LearnBridge {
  return {
    extractControls: vi.fn().mockResolvedValue(BASELINE),
    formMeta: vi.fn().mockResolvedValue({ submitName: '', heading: '', url: '' } as FormMeta),
    discoverTriggers: vi.fn().mockResolvedValue({ triggers: [], excluded: [] }),
    visibleDialogCount: vi.fn().mockResolvedValue(0),
    probeObserve: vi.fn().mockResolvedValue({ viewport: { w: 1024, h: 768 }, overlays: [] }),
    readBack: vi.fn().mockResolvedValue([]),
    optionPanelOpen: vi.fn().mockResolvedValue(false),
    extractControlsChecked: vi.fn().mockResolvedValue({ value: BASELINE, navigated: false }),
    visibleDialogCountChecked: vi.fn().mockResolvedValue({ value: 0, navigated: false }),
    detectRepeatGroups: vi.fn().mockResolvedValue([]),
    crossOriginFrames: vi.fn().mockResolvedValue([]),
    extractControlsInFrame: vi.fn().mockResolvedValue([]),
    discoverTriggersInFrame: vi.fn().mockResolvedValue({ triggers: [], excluded: [] }),
    probeFieldValidation: vi.fn().mockResolvedValue([]),
    ...overrides,
  };
}

describe('exploreReveals — F4c evidence-based combobox-trigger discovery', () => {
  it('registers a no-ARIA trigger as a combobox control ONLY when clicking it actually opened a dropdown', async () => {
    const bridge = fakeBridge({
      discoverTriggers: vi.fn().mockResolvedValue({ triggers: [{ kind: 'toggle', label: 'Currency', locator: 'css:#no-aria-trigger' }], excluded: [] }),
      optionPanelOpen: vi.fn().mockResolvedValue(true),
    });
    const dom = fakeDom();

    const result = await exploreReveals(bridge, dom, { budget: 5 });

    const discovered = result.controls.find((c) => c.locator === 'css:#no-aria-trigger');
    expect(discovered).toBeDefined();
    expect(discovered?.role).toBe('combobox');
    expect(discovered?.accessibleName).toBe('Currency');
  });

  it('never registers the trigger when the click did NOT open a dropdown (no false positives from clicking every safe button)', async () => {
    const bridge = fakeBridge({
      discoverTriggers: vi.fn().mockResolvedValue({ triggers: [{ kind: 'toggle', label: 'Show Advanced', locator: 'css:#harmless-button' }], excluded: [] }),
      optionPanelOpen: vi.fn().mockResolvedValue(false),
    });
    const dom = fakeDom();

    const result = await exploreReveals(bridge, dom, { budget: 5 });

    expect(result.controls.some((c) => c.locator === 'css:#harmless-button')).toBe(false);
  });

  it('reverts the trigger afterward either way — discovery never leaves the dropdown open', async () => {
    const bridge = fakeBridge({
      discoverTriggers: vi.fn().mockResolvedValue({ triggers: [{ kind: 'toggle', label: 'Currency', locator: 'css:#no-aria-trigger' }], excluded: [] }),
      optionPanelOpen: vi.fn().mockResolvedValue(true),
    });
    // Triggers discovered via bridge.discoverTriggers() apply/revert through
    // dom.clickLocator() (one resolve-then-click round trip), not separate
    // controlPoint + syntheticClickAt calls.
    const clickLocator = vi.fn().mockResolvedValue(true);
    const dom = fakeDom({ clickLocator });

    await exploreReveals(bridge, dom, { budget: 5 });

    // apply() clicks once to open it; revert() (kind 'toggle') clicks again to close it.
    expect(clickLocator).toHaveBeenCalledTimes(2);
    expect(clickLocator).toHaveBeenCalledWith('css:#no-aria-trigger');
  });
});

// The fix for a real, previously-silent bug: a probe that tears down the
// content script (a real page navigation) used to make bridge.extractControls()
// REJECT, which fell into the generic per-trigger `catch { skip }` — `aborted`
// never got set and the operator never learned exploration had derailed.
describe('exploreReveals — navigation is reported, never silently swallowed', () => {
  it('sets `aborted` with a navigation-specific reason when a probe tears down the page', async () => {
    const bridge = fakeBridge({
      discoverTriggers: vi.fn().mockResolvedValue({ triggers: [{ kind: 'toggle', label: 'Go', locator: 'css:#go' }], excluded: [] }),
      extractControlsChecked: vi.fn().mockResolvedValue({ value: [], navigated: true }),
    });
    const dom = fakeDom();

    const result = await exploreReveals(bridge, dom, { budget: 5 });

    expect(result.aborted).toBeDefined();
    expect(result.aborted).toMatch(/navigated away/i);
  });
});

// The collapse guard redesign: a set-diff against the snapshot taken
// immediately before THIS probe (not a static run-wide baseline), so the
// abort message can name the actual locators that vanished.
describe('exploreReveals — collapse guard names what actually vanished', () => {
  it('aborts with the missing locators named when the control set shrinks past the floor', async () => {
    const bridge = fakeBridge({
      discoverTriggers: vi.fn().mockResolvedValue({ triggers: [{ kind: 'toggle', label: 'Close', locator: 'css:#close' }], excluded: [] }),
      // 1 of BASELINE's 4 controls remains — well below the 50% floor.
      extractControlsChecked: vi.fn().mockResolvedValue({ value: [BASELINE[0]!], navigated: false }),
    });
    const dom = fakeDom();

    const result = await exploreReveals(bridge, dom, { budget: 5 });

    expect(result.aborted).toBeDefined();
    expect(result.aborted).toMatch(/collapsed the form/i);
    expect(result.aborted).toMatch(/getByLabel:B/); // a specific vanished locator, not just a count
  });
});

// depth-exceeded tracking: today, a field revealed at the exploration depth
// ceiling simply never gets its own triggers probed — with NO signal
// anywhere that this happened, indistinguishable from "nothing more to find".
describe('exploreReveals — depth-capped reveals are tracked, not silent', () => {
  it('records the trigger when its reveal lands exactly at maxDepth', async () => {
    const grown: RawControl[] = [...BASELINE, { tag: 'input', accessibleName: 'Extra', locator: 'getByLabel:Extra' }];
    const bridge = fakeBridge({
      discoverTriggers: vi.fn().mockResolvedValue({ triggers: [{ kind: 'toggle', label: 'Category', locator: 'css:#category' }], excluded: [] }),
      extractControlsChecked: vi.fn().mockResolvedValue({ value: grown, navigated: false }),
    });
    const dom = fakeDom();

    // maxDepth: 1 means the initial walk([], 1) call IS the depth ceiling —
    // its reveal can never recurse further.
    const result = await exploreReveals(bridge, dom, { budget: 5, maxDepth: 1 });

    expect(result.depthCapped).toContain('Category');
  });
});

// The post-revert integrity check: a "Load More"-shaped button's "revert"
// (clicking it again) can load MORE content instead of undoing anything — the
// collapse guard alone only ever watches for shrinkage, never this kind of
// unexpected growth.
describe('exploreReveals — irreversible probes are flagged, not silently accepted', () => {
  it('records an irreversible entry when a probe leaves EXTRA controls behind after revert', async () => {
    const grown: RawControl[] = [...BASELINE, { tag: 'input', accessibleName: 'Extra', locator: 'getByLabel:Extra' }];
    const bridge = fakeBridge({
      discoverTriggers: vi.fn().mockResolvedValue({ triggers: [{ kind: 'toggle', label: 'Load More', locator: 'css:#load-more' }], excluded: [] }),
      extractControlsChecked: vi.fn().mockResolvedValue({ value: grown, navigated: false }),
    });
    const dom = fakeDom();

    const result = await exploreReveals(bridge, dom, { budget: 5 });

    // Growth alone is not a collapse — the run keeps going...
    expect(result.aborted).toBeUndefined();
    // ...but the operator sees exactly which probe didn't fully revert.
    expect(result.irreversible?.some((ir) => ir.trigger === 'Load More' && ir.extra.includes('getByLabel:Extra'))).toBe(true);
  });

  // A real, confirmed bug (found from a live trace): an 'add-row' trigger's
  // revert() is a deliberate no-op ("a repeatable row is additive — keep it"),
  // so the SAME integrity check as above would find the new row still there
  // on EVERY single add-row click and flag it as "did not fully revert" —
  // even though non-reversion is the intended, correct behavior for that
  // kind, not a failure. This drowned out the genuinely rare "Load More"
  // case the check exists for.
  it('never flags an add-row trigger as irreversible — growth after an add-row click is expected, not a failure', async () => {
    const grown: RawControl[] = [...BASELINE, { tag: 'input', accessibleName: 'New Row Field', locator: 'getByLabel:New Row Field' }];
    const bridge = fakeBridge({
      discoverTriggers: vi.fn().mockResolvedValue({ triggers: [{ kind: 'add-row', label: 'Add Contact', locator: 'css:#add-contact' }], excluded: [] }),
      extractControlsChecked: vi.fn().mockResolvedValue({ value: grown, navigated: false }),
    });
    const dom = fakeDom();

    const result = await exploreReveals(bridge, dom, { budget: 5 });

    expect(result.irreversible ?? []).toHaveLength(0);
  });

  // A real, confirmed bug (found live: the operator watched "the add button
  // keeps clicking and checking the same rows again and again"). An add-row
  // button never disappears after being clicked, so collectTriggers()
  // rediscovers it at every depth level AND in every sibling branch of the
  // walk tree. The pre-existing parentPath dedup only blocks re-clicking a
  // trigger within its OWN ancestor chain — it does nothing for a SECOND,
  // independent trigger (e.g. "Add Phone") that gets driven once as a nested
  // side-effect of exploring "Add Email"'s branch, then driven AGAIN when the
  // outer loop reaches it directly. Each re-click just adds another empty,
  // structurally-identical row (add-row's revert is a no-op), for zero new
  // field shape.
  it('clicks each add-row trigger at most once for the whole run, even when a sibling branch already drove it', async () => {
    const ADD_A = { kind: 'add-row' as const, label: 'Add A', locator: 'css:#a' };
    const ADD_B = { kind: 'add-row' as const, label: 'Add B', locator: 'css:#b' };
    const A_ROW: RawControl = { tag: 'input', accessibleName: 'A Row 1', locator: 'css:#a-row-1' };
    const B_ROW: RawControl = { tag: 'input', accessibleName: 'B Row 1', locator: 'css:#b-row-1' };

    const clicked = new Set<string>();
    const clickLog: string[] = [];
    const snapshotFor = (): RawControl[] => [...BASELINE, ...(clicked.has('css:#a') ? [A_ROW] : []), ...(clicked.has('css:#b') ? [B_ROW] : [])];

    const bridge = fakeBridge({
      discoverTriggers: vi.fn().mockResolvedValue({ triggers: [ADD_A, ADD_B], excluded: [] }),
      extractControls: vi.fn().mockImplementation(async () => snapshotFor()),
      extractControlsChecked: vi.fn().mockImplementation(async () => ({ value: snapshotFor(), navigated: false })),
    });
    const dom = fakeDom({
      clickLocator: vi.fn().mockImplementation(async (locator: string) => {
        clickLog.push(locator);
        clicked.add(locator);
        return true;
      }),
    });

    await exploreReveals(bridge, dom, { budget: 20, maxDepth: 4 });

    expect(clickLog.filter((l) => l === 'css:#a')).toHaveLength(1);
    expect(clickLog.filter((l) => l === 'css:#b')).toHaveLength(1);
  });
});

// A real, confirmed bug (found from a live trace): the SAME physical field's
// fused accessibleName can drift between two captures of it —
// proximityLabel/sectionOf resolve relative to whatever else is on the page
// at that moment, so a LATER exploration seeing the same locator can name it
// differently than an EARLIER one did. Deduping by locator+name (as this
// used to) treated that drift as a brand-new control, re-merging the same
// locator a second time under a second name — which then collided as a
// "duplicate locator" at coverage time and silently dropped one of them.
// Confirmed live: a Create Contact form's "Select Type" email field was
// re-discovered 3 times under 3 different names, all sharing one locator.
describe('exploreReveals — the same locator discovered twice under a drifted name is ONE control, not two', () => {
  it('keeps the first-seen name and never double-merges a locator seen again under a different name', async () => {
    const X_FIRST: RawControl = { tag: 'input', accessibleName: 'Select Type', locator: 'css:#select-type-0' };
    const X_DRIFTED: RawControl = { tag: 'input', accessibleName: 'Select Type (Email Addresses *)', locator: 'css:#select-type-0' };
    const Y: RawControl = { tag: 'input', accessibleName: 'New Field', locator: 'css:#y' };

    let phase: 'base' | 'after-t1' | 'after-t2' = 'base';
    const snapshotFor = (): RawControl[] => {
      if (phase === 'after-t1') return [...BASELINE, X_FIRST];
      if (phase === 'after-t2') return [...BASELINE, X_DRIFTED, Y];
      return BASELINE;
    };

    const bridge = fakeBridge({
      discoverTriggers: vi.fn().mockResolvedValue({
        triggers: [
          { kind: 'toggle', label: 'T1', locator: 'css:#t1' },
          { kind: 'toggle', label: 'T2', locator: 'css:#t2' },
        ],
        excluded: [],
      }),
      extractControls: vi.fn().mockImplementation(async () => snapshotFor()),
      extractControlsChecked: vi.fn().mockImplementation(async () => ({ value: snapshotFor(), navigated: false })),
    });
    // A 'toggle' trigger's apply AND revert click the SAME locator (revert
    // just clicks it again) — so state has to track click PARITY per
    // locator, not just "which locator was last clicked".
    const clickCounts = new Map<string, number>();
    const dom = fakeDom({
      clickLocator: vi.fn().mockImplementation(async (locator: string) => {
        const count = (clickCounts.get(locator) ?? 0) + 1;
        clickCounts.set(locator, count);
        const odd = count % 2 === 1;
        if (locator === 'css:#t1') phase = odd ? 'after-t1' : 'base';
        else if (locator === 'css:#t2') phase = odd ? 'after-t2' : 'base';
        return true;
      }),
    });

    const result = await exploreReveals(bridge, dom, { budget: 5 });

    const selectTypeEntries = result.controls.filter((c) => c.locator === 'css:#select-type-0');
    expect(selectTypeEntries).toHaveLength(1);
    expect(selectTypeEntries[0]!.accessibleName).toBe('Select Type'); // first-seen name wins, not the drifted one
    expect(result.controls.some((c) => c.locator === 'css:#y')).toBe(true); // the genuinely new field is still captured
  });
});

// redactValue is what stands between a real record value (name/phone/address)
// and the backend's /trace route, which console.logs its payload verbatim —
// in a real deployment that's shared-log-aggregation territory, not a private
// terminal. This must never let the actual value through.
describe('redactValue — PII must never reach the backend trace log in the clear', () => {
  it('never includes the original value anywhere in its output', () => {
    const redacted = redactValue('+91 98765 43210');
    expect(redacted).not.toContain('98765');
    expect(redacted).not.toContain('+91');
  });

  it('preserves only a length hint, useful for sanity-checking without exposing data', () => {
    expect(redactValue('Acme Corporation')).toBe('[redacted, 16 chars]');
  });

  it('returns an empty string unchanged (nothing to redact)', () => {
    expect(redactValue('')).toBe('');
  });
});
