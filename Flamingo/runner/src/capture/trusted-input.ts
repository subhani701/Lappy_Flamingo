// Runner-side implementations of the shared widget-strategy transports (§3b).
//
// TrustedInput  → a Playwright CDP session dispatching raw Input.* commands.
// DomBridge     → the injected monitor (window.__voltusMonitor) via page.evaluate.
//
// The operator extension will provide the SAME two interfaces backed by
// chrome.debugger and direct monitor calls, so the strategy code is shared and
// dry-run executes the exact command sequence production ships.

import type { Page } from 'playwright-core';
import type { TrustedInput, DomBridge, Rect } from '../../../shared/runtime/widget-strategies.js';

// Trusted mouse/keyboard via CDP's Input domain (isTrusted at the browser level).
export async function cdpTrustedInput(page: Page): Promise<TrustedInput> {
  const cdp = await page.context().newCDPSession(page);
  return {
    async clickAt(x: number, y: number): Promise<void> {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 1, clickCount: 1 });
    },
    async typeText(text: string): Promise<void> {
      for (const ch of text) {
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', text: ch, key: ch });
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
      }
    },
    async pressKey(key: string): Promise<void> {
      const vk: Record<string, number> = { Enter: 13, Tab: 9, Escape: 27 };
      const p = { key, code: key, windowsVirtualKeyCode: vk[key] };
      await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...p });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...p });
    },
  };
}

// DOM measurements / read-back via the injected monitor.
export function monitorDomBridge(page: Page): DomBridge {
  return {
    rectOf: (primary) =>
      page.evaluate((p) => (globalThis as unknown as MonitorWindow).__voltusMonitor.rectOf(p), primary) as Promise<Rect | null>,
    optionRect: (value, contract) =>
      page.evaluate((a) => (globalThis as unknown as MonitorWindow).__voltusMonitor.optionRect(a.v, a.c), { v: value, c: contract }) as Promise<Rect | null>,
    clickOption: (value, contract) =>
      page.evaluate((a) => (globalThis as unknown as MonitorWindow).__voltusMonitor.clickOption(a.v, a.c), { v: value, c: contract }) as Promise<boolean>,
    clearControl: (primary) =>
      page.evaluate((p) => (globalThis as unknown as MonitorWindow).__voltusMonitor.clearControl(p), primary) as Promise<boolean>,
    controlPoint: (primary) =>
      page.evaluate((p) => (globalThis as unknown as MonitorWindow).__voltusMonitor.controlPoint(p), primary) as Promise<{ x: number; y: number } | null>,
    readControl: (primary) =>
      page.evaluate((p) => (globalThis as unknown as MonitorWindow).__voltusMonitor.readControl(p), primary) as Promise<{
        value: string;
        text: string;
      }>,
    focusedInScope: () =>
      page.evaluate(() => (globalThis as unknown as MonitorWindow).__voltusMonitor.focusedInScope()) as Promise<boolean>,
    focusControl: (primary) =>
      page.evaluate((p) => (globalThis as unknown as MonitorWindow).__voltusMonitor.focusControl(p), primary) as Promise<boolean>,
    selectOptionPoint: (primary, value) =>
      page.evaluate((a) => (globalThis as unknown as MonitorWindow).__voltusMonitor.selectOptionPoint(a.primary, a.value), { primary, value }) as Promise<{ x: number; y: number } | null>,
    readSelected: (primary) =>
      page.evaluate((p) => (globalThis as unknown as MonitorWindow).__voltusMonitor.readSelectedOption(p), primary) as Promise<{ value: string; text: string }>,
    syntheticClickAt: (x, y) =>
      page.evaluate((p) => (globalThis as unknown as MonitorWindow).__voltusMonitor.syntheticClickAt(p.x, p.y), { x, y }) as Promise<boolean>,
    syntheticType: (text) =>
      page.evaluate((t) => (globalThis as unknown as MonitorWindow).__voltusMonitor.syntheticType(t), text) as Promise<boolean>,
    syntheticKey: (key) =>
      page.evaluate((k) => (globalThis as unknown as MonitorWindow).__voltusMonitor.syntheticKey(k), key) as Promise<boolean>,
  };
}

interface MonitorWindow {
  __voltusMonitor: {
    rectOf: (p: string) => Rect | null;
    optionRect: (v: string, contract?: unknown) => Rect | null;
    clickOption: (v: string, contract?: unknown) => boolean;
    clearControl: (p: string) => boolean;
    controlPoint: (p: string) => { x: number; y: number } | null;
    readControl: (p: string) => { value: string; text: string };
    focusedInScope: () => boolean;
    focusControl: (p: string) => boolean;
    selectOptionPoint: (p: string, v: string) => { x: number; y: number } | null;
    readSelectedOption: (p: string) => { value: string; text: string };
    syntheticClickAt: (x: number, y: number) => boolean;
    syntheticType: (text: string) => boolean;
    syntheticKey: (key: string) => boolean;
  };
}
