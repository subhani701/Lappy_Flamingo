// Runner-side implementations of the shared widget-strategy transports (§3b).
//
// TrustedInput  → a Playwright CDP session dispatching raw Input.* commands.
// DomBridge     → the injected monitor (window.__voltusMonitor) via page.evaluate.
//
// The operator extension will provide the SAME two interfaces backed by
// chrome.debugger and direct monitor calls, so the strategy code is shared and
// dry-run executes the exact command sequence production ships.

import type { Page } from 'playwright-core';
import type { TrustedInput, DomBridge, Rect, RowScope } from '../../shared/widget-strategies.js';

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
      // Enter is the one non-printable key that still carries a `text`
      // payload — real Chrome/Playwright dispatch it as `text:'\r'` on a
      // `keyDown` event (their own convention: `type: text ? 'keyDown' :
      // 'rawKeyDown'`), not `rawKeyDown`. Tab/Escape have no printable text,
      // so `rawKeyDown` is correct for them exactly as before.
      const text = key === 'Enter' ? '\r' : undefined;
      const p = { key, code: key, windowsVirtualKeyCode: vk[key], ...(text ? { text } : {}) };
      await cdp.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...p });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...p });
    },
  };
}

// DOM measurements / read-back via the injected monitor. Every method that
// takes a `scope?: RowScope` (a RepeatGroup field write — see
// shared/widget-strategies.ts's doc comment) forwards it unchanged into
// page.evaluate, which hands it to the SAME monitor.ts wrapper functions the
// extension's messagingDomBridge calls via content.ts — one shared row-
// resolution implementation, two transports. Never resolved on the Node side:
// a RowScope is plain JSON, re-resolved to a live element inside the page by
// monitor.ts's resolveRowRoot, exactly as the extension does.
export function monitorDomBridge(page: Page): DomBridge {
  return {
    rectOf: (primary, scope) =>
      page.evaluate((a) => (globalThis as unknown as MonitorWindow).__voltusMonitor.rectOf(a.p, a.s), { p: primary, s: scope }) as Promise<Rect | null>,
    optionRect: (value, contract) =>
      page.evaluate((a) => (globalThis as unknown as MonitorWindow).__voltusMonitor.optionRect(a.v, a.c), { v: value, c: contract }) as Promise<Rect | null>,
    clickOption: (value, contract) =>
      page.evaluate((a) => (globalThis as unknown as MonitorWindow).__voltusMonitor.clickOption(a.v, a.c), { v: value, c: contract }) as Promise<boolean>,
    pickFirstOption: (contract) =>
      page.evaluate((c) => (globalThis as unknown as MonitorWindow).__voltusMonitor.pickFirstOption(c), contract) as Promise<string>,
    clearControl: (primary, scope) =>
      page.evaluate((a) => (globalThis as unknown as MonitorWindow).__voltusMonitor.clearControl(a.p, a.s), { p: primary, s: scope }) as Promise<boolean>,
    controlPoint: (primary, scope) =>
      page.evaluate((a) => (globalThis as unknown as MonitorWindow).__voltusMonitor.controlPoint(a.p, a.s), { p: primary, s: scope }) as Promise<{ x: number; y: number } | null>,
    readControl: (primary, scope) =>
      page.evaluate((a) => (globalThis as unknown as MonitorWindow).__voltusMonitor.readControl(a.p, a.s), { p: primary, s: scope }) as Promise<{
        value: string;
        text: string;
      }>,
    focusedInScope: (scope) =>
      page.evaluate((s) => (globalThis as unknown as MonitorWindow).__voltusMonitor.focusedInScope(s), scope) as Promise<boolean>,
    focusControl: (primary, scope) =>
      page.evaluate((a) => (globalThis as unknown as MonitorWindow).__voltusMonitor.focusControl(a.p, a.s), { p: primary, s: scope }) as Promise<boolean>,
    selectOptionPoint: (primary, value, scope) =>
      page.evaluate((a) => (globalThis as unknown as MonitorWindow).__voltusMonitor.selectOptionPoint(a.primary, a.value, a.s), { primary, value, s: scope }) as Promise<{ x: number; y: number } | null>,
    selectAnyOptionPoint: (primary, scope) =>
      page.evaluate((a) => (globalThis as unknown as MonitorWindow).__voltusMonitor.selectAnyOptionPoint(a.p, a.s), { p: primary, s: scope }) as Promise<{ x: number; y: number } | null>,
    readSelected: (primary, scope) =>
      page.evaluate((a) => (globalThis as unknown as MonitorWindow).__voltusMonitor.readSelectedOption(a.p, a.s), { p: primary, s: scope }) as Promise<{ value: string; text: string }>,
    syntheticClickAt: (x, y) =>
      page.evaluate((p) => (globalThis as unknown as MonitorWindow).__voltusMonitor.syntheticClickAt(p.x, p.y), { x, y }) as Promise<boolean>,
    syntheticType: (text) =>
      page.evaluate((t) => (globalThis as unknown as MonitorWindow).__voltusMonitor.syntheticType(t), text) as Promise<boolean>,
    syntheticKey: (key) =>
      page.evaluate((k) => (globalThis as unknown as MonitorWindow).__voltusMonitor.syntheticKey(k), key) as Promise<boolean>,
    setMultiSelect: (primary, values, scope) =>
      page.evaluate((a) => (globalThis as unknown as MonitorWindow).__voltusMonitor.setNativeMultiSelect(a.p, a.v, a.s), { p: primary, v: values, s: scope }) as Promise<boolean>,
    fillOtpGroup: (primary, value, scope) =>
      page.evaluate((a) => (globalThis as unknown as MonitorWindow).__voltusMonitor.fillOtpGroup(a.p, a.v, a.s), { p: primary, v: value, s: scope }) as Promise<boolean>,
    readOtpGroup: (primary, scope) =>
      page.evaluate((a) => (globalThis as unknown as MonitorWindow).__voltusMonitor.readOtpGroup(a.p, a.s), { p: primary, s: scope }) as Promise<string>,
    countRowContainers: (rowLocator) =>
      page.evaluate((r) => (globalThis as unknown as MonitorWindow).__voltusMonitor.countRowContainers(r), rowLocator) as Promise<number>,
  };
}

interface MonitorWindow {
  __voltusMonitor: {
    rectOf: (p: string, scope?: RowScope) => Rect | null;
    optionRect: (v: string, contract?: unknown) => Rect | null;
    clickOption: (v: string, contract?: unknown) => boolean;
    pickFirstOption: (contract?: unknown) => string;
    clearControl: (p: string, scope?: RowScope) => boolean;
    controlPoint: (p: string, scope?: RowScope) => { x: number; y: number } | null;
    readControl: (p: string, scope?: RowScope) => { value: string; text: string };
    focusedInScope: (scope?: RowScope) => boolean;
    focusControl: (p: string, scope?: RowScope) => boolean;
    selectOptionPoint: (p: string, v: string, scope?: RowScope) => { x: number; y: number } | null;
    selectAnyOptionPoint: (p: string, scope?: RowScope) => { x: number; y: number } | null;
    readSelectedOption: (p: string, scope?: RowScope) => { value: string; text: string };
    syntheticClickAt: (x: number, y: number) => boolean;
    syntheticType: (text: string) => boolean;
    syntheticKey: (key: string) => boolean;
    setNativeMultiSelect: (p: string, values: string[], scope?: RowScope) => boolean;
    fillOtpGroup: (p: string, value: string, scope?: RowScope) => boolean;
    readOtpGroup: (p: string, scope?: RowScope) => string;
    countRowContainers: (rowLocator: RowScope['rowLocator']) => number;
  };
}
