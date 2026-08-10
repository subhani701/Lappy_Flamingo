// select-many — a multi-value control (native <select multiple>, or a
// tag/chip-style combobox). Verifies both the native-select fast path and the
// generic per-value open/type/pick fallback, entirely against fake
// TrustedInput/DomBridge transports (no real browser needed — the whole point
// of the transport-agnostic design in widget-strategies.ts).
import { describe, it, expect, vi } from 'vitest';
import { runSelectManyStrategy, type DomBridge, type TrustedInput } from '../../shared/widget-strategies.js';
import type { Step } from '../../shared/recipe.js';

function step(overrides: Partial<Step> = {}): Step {
  return {
    id: 'tags',
    bindsTo: 'tags',
    locator: { primary: 'getByLabel:Tags', fallbacks: [] },
    action: 'select-many',
    idempotent: true,
    required: true,
    inputTier: 'native',
    verify: { readBack: 'text', match: 'contains', normalize: 'none' },
    ...overrides,
  } as Step;
}

const input: TrustedInput = {
  clickAt: vi.fn().mockResolvedValue(undefined),
  typeText: vi.fn().mockResolvedValue(undefined),
  pressKey: vi.fn().mockResolvedValue(undefined),
};
const wait = async (): Promise<void> => undefined;

describe('runSelectManyStrategy — native <select multiple> path', () => {
  it('sets every split value at once via setMultiSelect and verifies the read-back', async () => {
    const setMultiSelect = vi.fn().mockResolvedValue(true);
    const dom = {
      setMultiSelect,
      readControl: vi.fn().mockResolvedValue({ value: '', text: 'Red, Blue' }),
    } as unknown as DomBridge;

    const result = await runSelectManyStrategy(step(), 'Red, Blue', { input, dom, wait });

    expect(setMultiSelect).toHaveBeenCalledWith('getByLabel:Tags', ['Red', 'Blue'], undefined);
    expect(result).toEqual({ ok: true, note: 'selected', actual: 'Red, Blue' });
  });

  it('respects a custom multiDelimiter', async () => {
    const setMultiSelect = vi.fn().mockResolvedValue(true);
    const dom = {
      setMultiSelect,
      readControl: vi.fn().mockResolvedValue({ value: '', text: 'Red | Blue' }),
    } as unknown as DomBridge;

    await runSelectManyStrategy(step({ multiDelimiter: '|' }), 'Red | Blue', { input, dom, wait });

    expect(setMultiSelect).toHaveBeenCalledWith('getByLabel:Tags', ['Red', 'Blue'], undefined);
  });

  it('reports a miss when the read-back is missing one of the wanted values', async () => {
    const dom = {
      setMultiSelect: vi.fn().mockResolvedValue(true),
      readControl: vi.fn().mockResolvedValue({ value: '', text: 'Red' }), // "Blue" never landed
    } as unknown as DomBridge;

    const result = await runSelectManyStrategy(step(), 'Red, Blue', { input, dom, wait });

    expect(result.ok).toBe(false);
  });
});

describe('runSelectManyStrategy — tag/chip combobox fallback (no setMultiSelect)', () => {
  it('opens, types, and picks once per value, then verifies all landed', async () => {
    const clickOption = vi.fn().mockResolvedValue(true);
    const readTexts = ['Red', 'Red, Blue']; // grows after each pick
    const dom = {
      controlPoint: vi.fn().mockResolvedValue({ x: 1, y: 1 }),
      focusedInScope: vi.fn().mockResolvedValue(true),
      clickOption,
      readControl: vi.fn().mockImplementation(async () => ({ value: '', text: readTexts[readTexts.length - 1] })),
    } as unknown as DomBridge;

    const result = await runSelectManyStrategy(step(), 'Red, Blue', { input, dom, wait });

    expect(clickOption).toHaveBeenCalledTimes(2);
    expect(clickOption).toHaveBeenNthCalledWith(1, 'Red', undefined);
    expect(clickOption).toHaveBeenNthCalledWith(2, 'Blue', undefined);
    expect(result).toEqual({ ok: true, note: 'selected', actual: 'Red, Blue' });
  });

  it('reports a miss (with the last failure noted) when a value never appears as an option', async () => {
    const dom = {
      controlPoint: vi.fn().mockResolvedValue({ x: 1, y: 1 }),
      focusedInScope: vi.fn().mockResolvedValue(true),
      clickOption: vi.fn().mockResolvedValue(false),
      readControl: vi.fn().mockResolvedValue({ value: '', text: '' }),
    } as unknown as DomBridge;

    const result = await runSelectManyStrategy(step(), 'Red, Blue', { input, dom, wait });

    expect(result.ok).toBe(false);
    expect(result.note).toMatch(/no matching option appeared for "Blue"/);
  });
});

describe('runSelectManyStrategy — trivial input', () => {
  it('is a clean no-op success for an empty value', async () => {
    const dom = {} as DomBridge;
    expect(await runSelectManyStrategy(step(), '   ', { input, dom, wait })).toEqual({ ok: true, note: 'no value', actual: '' });
  });
});
