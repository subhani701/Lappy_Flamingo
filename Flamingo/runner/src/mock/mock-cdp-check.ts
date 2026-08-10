// Offline check for the CDP input tier (§3b) — the riskiest path, otherwise only
// testable against the live portal. Launches a throwaway Chrome against the mock
// portal's server-backed autocomplete (which only responds to TRUSTED input,
// like the real Voltus comboboxes) and proves:
//   1. a naive synthetic fill does NOT commit (the isTrusted gate holds), and
//   2. the shared runComboboxStrategy over trusted CDP input DOES commit.
//
// Prereq: the mock running. Usage:
//   PORT=3999 node ../mock/server.js &
//   npm run check:cdp                 # or: MOCK_URL=http://localhost:3999 ...

import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cdpTrustedInput, monitorDomBridge } from '../capture/trusted-input.js';
import { runComboboxStrategy } from '../../../shared/runtime/widget-strategies.js';

const MOCK_URL = process.env['MOCK_URL'] ?? 'http://localhost:3999';
const CHROME = process.env['CHROME_PATH'] ?? '/usr/bin/google-chrome';
const MONITOR = fileURLToPath(new URL('../../../extension/dist/monitor.js', import.meta.url));

async function main(): Promise<void> {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(`${MOCK_URL}/booking/air`);
    await page.evaluate(readFileSync(MONITOR, 'utf8'));
    await page.evaluate('globalThis.__name = globalThis.__name || function (f) { return f; };');

    // 1. Naive synthetic fill must NOT commit (isTrusted gate).
    await page.evaluate(() => {
      const g = globalThis as unknown as { document: any; HTMLInputElement: any; Event: any };
      const i = g.document.getElementById('commodity');
      const desc = Object.getOwnPropertyDescriptor(g.HTMLInputElement.prototype, 'value') as { set: (v: string) => void };
      desc.set.call(i, 'General Cargo');
      i.dispatchEvent(new g.Event('input', { bubbles: true }));
    });
    await page.waitForTimeout(400);
    const naive = (await page.evaluate(() => (globalThis as unknown as { document: any }).document.getElementById('commodity-value').value)) as string;

    // 2. Shared strategy over trusted CDP input MUST commit.
    const io = { input: await cdpTrustedInput(page), dom: monitorDomBridge(page), wait: (ms: number) => page.waitForTimeout(ms) };
    const step = {
      id: 'commodity',
      bindsTo: 'Commodity',
      locator: { primary: 'getByLabel:Commodity', fallbacks: [] },
      action: 'combobox' as const,
      idempotent: true,
      required: true,
      inputTier: 'cdp' as const,
      verify: { readBack: 'value' as const, match: 'contains' as const, normalize: 'none' as const },
    };
    const result = await runComboboxStrategy(step, 'General Cargo', io);
    const committed = (await page.evaluate(() => (globalThis as unknown as { document: any }).document.getElementById('commodity-value').value)) as string;

    const gateHeld = naive === '';
    const cdpWorked = result.ok && committed === 'General Cargo';
    console.log(`isTrusted gate (naive fill rejected): ${gateHeld ? 'PASS' : 'FAIL (committed "' + naive + '")'}`);
    console.log(`CDP tier (trusted strategy commits):  ${cdpWorked ? 'PASS' : 'FAIL (' + result.note + ', committed "' + committed + '")'}`);
    if (!gateHeld || !cdpWorked) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main().catch((error: unknown) => {
  console.error('mock-cdp-check failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
