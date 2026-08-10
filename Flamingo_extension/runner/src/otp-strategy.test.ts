// otp-split — a verification-code group (N single-character boxes, one
// value). Against fake DomBridge transports, same style as
// select-many-strategy.test.ts.
import { describe, it, expect, vi } from 'vitest';
import { runOtpStrategy, type DomBridge, type TrustedInput } from '../../shared/widget-strategies.js';
import type { Step } from '../../shared/recipe.js';

function step(): Step {
  return {
    id: 'code',
    bindsTo: 'code',
    locator: { primary: 'getByLabel:Verification Code', fallbacks: [] },
    action: 'fill',
    idempotent: true,
    required: true,
    inputTier: 'native',
    strategy: 'otp-split',
    verify: { readBack: 'value', match: 'exact', normalize: 'none' },
  } as Step;
}

const input: TrustedInput = { clickAt: vi.fn(), typeText: vi.fn(), pressKey: vi.fn() };
const wait = async (): Promise<void> => undefined;

describe('runOtpStrategy', () => {
  it('fills the group and verifies the read-back matches', async () => {
    const fillOtpGroup = vi.fn().mockResolvedValue(true);
    const dom = { fillOtpGroup, readOtpGroup: vi.fn().mockResolvedValue('1234') } as unknown as DomBridge;

    const result = await runOtpStrategy(step(), '1234', { input, dom, wait });

    expect(fillOtpGroup).toHaveBeenCalledWith('getByLabel:Verification Code', '1234', undefined);
    expect(result).toEqual({ ok: true, note: 'filled', actual: '1234' });
  });

  it('reports a miss when the group cannot be found (no boxes matched)', async () => {
    const dom = { fillOtpGroup: vi.fn().mockResolvedValue(false), readOtpGroup: vi.fn() } as unknown as DomBridge;
    const result = await runOtpStrategy(step(), '1234', { input, dom, wait });
    expect(result.ok).toBe(false);
    expect(result.note).toMatch(/not found/);
  });

  it('reports a miss when a box reverted and the read-back does not match', async () => {
    const dom = {
      fillOtpGroup: vi.fn().mockResolvedValue(true),
      readOtpGroup: vi.fn().mockResolvedValue('12'), // two boxes reverted
    } as unknown as DomBridge;
    const result = await runOtpStrategy(step(), '1234', { input, dom, wait });
    expect(result.ok).toBe(false);
    expect(result.note).toMatch(/does not match/);
  });

  it('reports unsupported on a transport with no OTP-group support', async () => {
    const dom = {} as DomBridge;
    const result = await runOtpStrategy(step(), '1234', { input, dom, wait });
    expect(result).toEqual({ ok: false, note: 'transport has no OTP-group support', actual: '' });
  });

  it('is a clean no-op success for an empty value', async () => {
    const dom = {} as DomBridge;
    expect(await runOtpStrategy(step(), '   ', { input, dom, wait })).toEqual({ ok: true, note: 'no value', actual: '' });
  });
});
