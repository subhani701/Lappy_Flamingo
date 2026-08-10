// monitorDomBridge is the runner's half of the transport-parity contract:
// the SAME shared/widget-strategies.ts DomBridge interface the extension's
// messaging/dom-bridge.ts implements, just carried over page.evaluate instead
// of chrome.tabs.sendMessage. The row-resolution logic itself lives entirely
// in the injected monitor bundle (shared by both transports — see
// monitor.global.ts) — what these tests pin down is narrower but just as
// load-bearing: that a RowScope passed into a DomBridge call actually reaches
// window.__voltusMonitor unchanged, on every scope-carrying method. A typo in
// the {p, s}-style arg-unwrapping here would silently drop row scoping and
// reintroduce the wrong-row-corruption bug this whole feature exists to fix.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Page } from 'playwright-core';
import { monitorDomBridge } from './trusted-input.js';
import type { RowScope } from '../../shared/widget-strategies.js';

const SCOPE: RowScope = { rowLocator: { primary: 'css:tr', fallbacks: [] }, rowIndex: 1 };

function fakePage(monitor: Record<string, ReturnType<typeof vi.fn>>): Page {
  (globalThis as unknown as { __voltusMonitor: unknown }).__voltusMonitor = monitor;
  return {
    // Playwright's real evaluate serializes `arg` across the CDP boundary; a
    // fake page just calls straight through — the SAME function, the SAME
    // single arg, executed against the (patched) globalThis in this process.
    evaluate: (fn: (arg: unknown) => unknown, arg: unknown) => Promise.resolve(fn(arg)),
  } as unknown as Page;
}

describe('monitorDomBridge — scope forwarding', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('rectOf forwards the primary and the scope unchanged', async () => {
    const rectOf = vi.fn().mockReturnValue(null);
    const dom = monitorDomBridge(fakePage({ rectOf }));
    await dom.rectOf('getByLabel:Qty', SCOPE);
    expect(rectOf).toHaveBeenCalledWith('getByLabel:Qty', SCOPE);
  });

  it('controlPoint forwards the primary and the scope unchanged', async () => {
    const controlPoint = vi.fn().mockReturnValue({ x: 1, y: 2 });
    const dom = monitorDomBridge(fakePage({ controlPoint }));
    await dom.controlPoint('getByLabel:Qty', SCOPE);
    expect(controlPoint).toHaveBeenCalledWith('getByLabel:Qty', SCOPE);
  });

  it('readControl forwards the primary and the scope unchanged', async () => {
    const readControl = vi.fn().mockReturnValue({ value: '', text: '' });
    const dom = monitorDomBridge(fakePage({ readControl }));
    await dom.readControl('getByLabel:Qty', SCOPE);
    expect(readControl).toHaveBeenCalledWith('getByLabel:Qty', SCOPE);
  });

  it('clearControl forwards the primary and the scope unchanged', async () => {
    const clearControl = vi.fn().mockReturnValue(true);
    const dom = monitorDomBridge(fakePage({ clearControl }));
    await dom.clearControl('getByLabel:Qty', SCOPE);
    expect(clearControl).toHaveBeenCalledWith('getByLabel:Qty', SCOPE);
  });

  it('focusedInScope forwards the scope unchanged', async () => {
    const focusedInScope = vi.fn().mockReturnValue(true);
    const dom = monitorDomBridge(fakePage({ focusedInScope }));
    await dom.focusedInScope(SCOPE);
    expect(focusedInScope).toHaveBeenCalledWith(SCOPE);
  });

  it('focusControl forwards the primary and the scope unchanged', async () => {
    const focusControl = vi.fn().mockReturnValue(true);
    const dom = monitorDomBridge(fakePage({ focusControl }));
    await dom.focusControl('getByLabel:Qty', SCOPE);
    expect(focusControl).toHaveBeenCalledWith('getByLabel:Qty', SCOPE);
  });

  it('selectOptionPoint forwards the primary, value, and scope unchanged', async () => {
    const selectOptionPoint = vi.fn().mockReturnValue({ x: 1, y: 2 });
    const dom = monitorDomBridge(fakePage({ selectOptionPoint }));
    await dom.selectOptionPoint('getByLabel:Incoterms', 'FOB', SCOPE);
    expect(selectOptionPoint).toHaveBeenCalledWith('getByLabel:Incoterms', 'FOB', SCOPE);
  });

  it('readSelected forwards the primary and the scope unchanged', async () => {
    const readSelectedOption = vi.fn().mockReturnValue({ value: '', text: '' });
    const dom = monitorDomBridge(fakePage({ readSelectedOption }));
    await dom.readSelected('getByLabel:Incoterms', SCOPE);
    expect(readSelectedOption).toHaveBeenCalledWith('getByLabel:Incoterms', SCOPE);
  });

  it('setMultiSelect forwards the primary, values, and scope unchanged', async () => {
    const setNativeMultiSelect = vi.fn().mockReturnValue(true);
    const dom = monitorDomBridge(fakePage({ setNativeMultiSelect }));
    await dom.setMultiSelect!('getByLabel:Tags', ['Red', 'Blue'], SCOPE);
    expect(setNativeMultiSelect).toHaveBeenCalledWith('getByLabel:Tags', ['Red', 'Blue'], SCOPE);
  });

  it('fillOtpGroup / readOtpGroup forward the scope unchanged', async () => {
    const fillOtpGroup = vi.fn().mockReturnValue(true);
    const readOtpGroup = vi.fn().mockReturnValue('1234');
    const dom = monitorDomBridge(fakePage({ fillOtpGroup, readOtpGroup }));
    await dom.fillOtpGroup!('getByLabel:Code', '1234', SCOPE);
    await dom.readOtpGroup!('getByLabel:Code', SCOPE);
    expect(fillOtpGroup).toHaveBeenCalledWith('getByLabel:Code', '1234', SCOPE);
    expect(readOtpGroup).toHaveBeenCalledWith('getByLabel:Code', SCOPE);
  });

  it('countRowContainers forwards the rowLocator unchanged and returns the live count', async () => {
    const countRowContainers = vi.fn().mockReturnValue(3);
    const dom = monitorDomBridge(fakePage({ countRowContainers }));
    const n = await dom.countRowContainers(SCOPE.rowLocator);
    expect(countRowContainers).toHaveBeenCalledWith(SCOPE.rowLocator);
    expect(n).toBe(3);
  });

  it('every scope-carrying method still works with scope omitted (flat-step call, unchanged behavior)', async () => {
    const controlPoint = vi.fn().mockReturnValue({ x: 1, y: 2 });
    const dom = monitorDomBridge(fakePage({ controlPoint }));
    await dom.controlPoint('getByLabel:POL');
    expect(controlPoint).toHaveBeenCalledWith('getByLabel:POL', undefined);
  });
});
