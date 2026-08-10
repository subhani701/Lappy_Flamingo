// exploreStructural's `skip` option is the F3/G3 dedup fix: without it, this
// pass independently re-enumerates and re-drives the SAME
// checkbox/select/button-group candidates F3 (exploreReveals) already drove
// and reverted earlier in the same learn run — ~2x redundant live-DOM
// mutation for no additional information. These tests pin the filter down
// directly against the pure candidate-enumeration path.

import { describe, it, expect, vi } from 'vitest';
import type { RawControl } from '../../../shared/form-model.js';
import type { DomBridge } from '../../../shared/widget-strategies.js';
import type { LearnBridge, FormMeta } from '../messaging/learn-bridge.js';
import { exploreStructural } from './structural.js';

const CHECKBOX: RawControl = { tag: 'input', type: 'checkbox', accessibleName: 'Agree', locator: 'getByLabel:Agree' };

function fakeDom(overrides: Partial<DomBridge> = {}): DomBridge {
  return {
    rectOf: vi.fn().mockResolvedValue(null),
    optionRect: vi.fn().mockResolvedValue(null),
    clickOption: vi.fn().mockResolvedValue(false),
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
    ...overrides,
  } as DomBridge;
}

function fakeBridge(overrides: Partial<LearnBridge> = {}): LearnBridge {
  return {
    extractControls: vi.fn().mockResolvedValue([CHECKBOX]),
    formMeta: vi.fn().mockResolvedValue({ submitName: '', heading: '', url: '' } as FormMeta),
    discoverTriggers: vi.fn().mockResolvedValue({ triggers: [], excluded: [] }),
    visibleDialogCount: vi.fn().mockResolvedValue(0),
    probeObserve: vi.fn().mockResolvedValue({ viewport: { w: 1024, h: 768 }, overlays: [] }),
    readBack: vi.fn().mockResolvedValue([]),
    optionPanelOpen: vi.fn().mockResolvedValue(false),
    extractControlsChecked: vi.fn().mockResolvedValue({ value: [CHECKBOX], navigated: false }),
    visibleDialogCountChecked: vi.fn().mockResolvedValue({ value: 0, navigated: false }),
    detectRepeatGroups: vi.fn().mockResolvedValue([]),
    crossOriginFrames: vi.fn().mockResolvedValue([]),
    extractControlsInFrame: vi.fn().mockResolvedValue([]),
    discoverTriggersInFrame: vi.fn().mockResolvedValue({ triggers: [], excluded: [] }),
    probeFieldValidation: vi.fn().mockResolvedValue([]),
    ...overrides,
  };
}

describe('exploreStructural — skip option (F3/G3 dedup)', () => {
  it('drives a checkbox candidate when no skip set is given (baseline)', async () => {
    const controlPoint = vi.fn().mockResolvedValue({ x: 1, y: 1 });
    const dom = fakeDom({ controlPoint });

    await exploreStructural(fakeBridge(), dom, { budget: 5 });

    expect(controlPoint).toHaveBeenCalledWith('getByLabel:Agree');
  });

  it('never drives a candidate whose key is already in the skip set', async () => {
    const controlPoint = vi.fn().mockResolvedValue({ x: 1, y: 1 });
    const dom = fakeDom({ controlPoint });
    const skip = new Set(['getByLabel:Agree::']); // interactionKey(locator, undefined)

    await exploreStructural(fakeBridge(), dom, { budget: 5, skip });

    expect(controlPoint).not.toHaveBeenCalled();
  });
});
