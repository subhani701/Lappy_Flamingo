// Phase C / Layer 2 (§7.2) — the full recipe runs against the MOCK portal
// (a portal we own), offline, with a REAL submit and REAL fault injection:
//   1. happy path  — fill + submit → confirmation, §5.2 detection = confirmed.
//   2. move-submit — the Book button is renamed → submit locator MISSES → HALT
//                    (never healed, §3.3). The critical safety proof.
//   3. rename-mawb — primary label misses → the #mawb fallback resolves (§3.2).
//   4. error       — portal rejects → §5.2 detection = failed (not confirmed).
// Zero commercial consequence: it's our mock. This is how §7 says submit is
// tested — never by a real booking.
//
// Usage:  npm run check:mock

import { chromium, type Page } from 'playwright-core';
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Recipe } from '../../../shared/recipe/recipe.js';

const CHROME = process.env['CHROME_PATH'] ?? '/usr/bin/google-chrome';
const PORT = 3987;
const BASE = `http://localhost:${PORT}`;
const MONITOR = fileURLToPath(new URL('../../../extension/dist/monitor.js', import.meta.url));
const RECIPE = fileURLToPath(new URL('../../../portals/calogi/recipes/booking.json', import.meta.url));

const recipe = JSON.parse(readFileSync(RECIPE, 'utf8')) as Recipe;
const record: Record<string, string> = {
  masterAirWaybill: '176-12345678', flightNumber: 'EK524', shipperName: 'Voltus Freight FZE',
  consigneeName: 'Stark Logistics', origin: 'DXB', destination: 'HYD', pieces: '12',
  grossWeightKg: '450', chargeableWeightKg: '520', natureOfGoods: 'Machine parts', declaredValueForCarriage: 'NVD',
  dangerousGoods: 'No',
};

interface M {
  __voltusMonitor: {
    probeRecipe: (r: unknown) => { ready: boolean; steps: Array<{ id: string; resolved: boolean; usedFallback?: boolean }>; submit: { resolved: boolean } };
    fillForm: (r: unknown, rec: Record<string, unknown>, o: { dryRun: boolean }) => unknown;
    submitRecipe: (r: unknown) => { phase: string };
    checkSuccess: (r: unknown) => { ok: boolean; phase: string; confirmation?: string; reason?: string };
    submitPoint: (primary: string) => Promise<{ ready: true; x: number; y: number } | { ready: false; reason: string } | null>;
    syntheticClickAt: (x: number, y: number) => boolean;
    focusControl: (primary: string) => boolean;
    syntheticKey: (key: string) => boolean;
  };
}

async function inject(page: Page): Promise<void> {
  await page.evaluate(readFileSync(MONITOR, 'utf8'));
  await page.evaluate('globalThis.__name = globalThis.__name || function (f) { return f; };');
}

const results: Array<[string, boolean, string]> = [];
const check = (name: string, pass: boolean, detail = ''): void => {
  results.push([name, pass, detail]);
  console.log(`  ${pass ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
};

async function main(): Promise<void> {
  const mock: ChildProcess = spawn('node', [fileURLToPath(new URL('../../../mock/server.js', import.meta.url))], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: 'ignore',
  });
  await new Promise((r) => setTimeout(r, 800));

  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });

    // 1. Happy path — real fill + real submit → confirmation, detection=confirmed.
    await page.goto(`${BASE}/booking/air`);
    await inject(page);
    const probe = await page.evaluate((r) => (globalThis as unknown as M).__voltusMonitor.probeRecipe(r), recipe as unknown);
    check('happy: form ready + all steps + submit resolve', probe.ready && probe.steps.every((s) => s.resolved) && probe.submit.resolved);
    await page.evaluate((a) => (globalThis as unknown as M).__voltusMonitor.fillForm(a.r, a.rec, { dryRun: false }), { r: recipe as unknown, rec: record });
    // Submit navigates (real form POST) — the evaluate context is destroyed by the
    // navigation; that's the submit working, so swallow the expected error.
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'load' }).catch(() => {}),
      page.evaluate((r) => (globalThis as unknown as M).__voltusMonitor.submitRecipe(r), recipe as unknown).catch(() => {}),
    ]);
    await inject(page);
    const cs = await page.evaluate((r) => (globalThis as unknown as M).__voltusMonitor.checkSuccess(r), recipe as unknown);
    check('happy: submit committed + detection=confirmed', cs.phase === 'confirmed' && /^CAL-\d{6,}$/.test(cs.confirmation ?? ''), `${cs.phase} ${cs.confirmation ?? ''}`);

    // 2. move-submit — submit locator MISSES → HALT (never healed).
    await page.goto(`${BASE}/booking/air?fault=move-submit`);
    await inject(page);
    const p2 = await page.evaluate((r) => (globalThis as unknown as M).__voltusMonitor.probeRecipe(r), recipe as unknown);
    const halted = (await page.evaluate((r) => (globalThis as unknown as M).__voltusMonitor.submitRecipe(r), recipe as unknown)).phase === 'halted';
    check('move-submit: submit locator misses → HALT (not healed)', !p2.submit.resolved && halted);

    // 3. rename-mawb — primary label misses, #mawb fallback resolves (§3.2).
    await page.goto(`${BASE}/booking/air?fault=rename-mawb`);
    await inject(page);
    const p3 = await page.evaluate((r) => (globalThis as unknown as M).__voltusMonitor.probeRecipe(r), recipe as unknown);
    const mawb = p3.steps.find((s) => s.id === 'mawb' || s.id === 'master-air-waybill');
    check('rename-mawb: fallback chain resolves the renamed field', Boolean(mawb?.resolved && mawb?.usedFallback), mawb ? `resolved=${mawb.resolved} fallback=${mawb.usedFallback}` : 'step not found');

    // 4. error-on-submit — portal rejects → detection=failed.
    await page.goto(`${BASE}/booking/air?fault=error-on-submit`);
    await inject(page);
    await page.evaluate((a) => (globalThis as unknown as M).__voltusMonitor.fillForm(a.r, a.rec, { dryRun: false }), { r: recipe as unknown, rec: record });
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'load' }).catch(() => {}),
      page.evaluate((r) => (globalThis as unknown as M).__voltusMonitor.submitRecipe(r), recipe as unknown).catch(() => {}),
    ]);
    await inject(page);
    const cs4 = await page.evaluate((r) => (globalThis as unknown as M).__voltusMonitor.checkSuccess(r), recipe as unknown);
    check('error-on-submit: detection=failed (invariant #1)', cs4.phase === 'failed', `${cs4.phase}: ${cs4.reason ?? ''}`);

    // 5. OPERATOR submit path (Phase D): actionability → synthetic click, with an
    //    Enter-fallback when a coordinate click doesn't take. This is the SHIPPED
    //    path (submitPoint + synthetic input), proven to commit offline.
    await page.goto(`${BASE}/booking/air`);
    await inject(page);
    await page.evaluate((a) => (globalThis as unknown as M).__voltusMonitor.fillForm(a.r, a.rec, { dryRun: false }), { r: recipe as unknown, rec: record });
    const sp = await page.evaluate((primary) => (globalThis as unknown as M).__voltusMonitor.submitPoint(primary), recipe.submit.locator.primary);
    const ready = Boolean(sp && 'ready' in sp && sp.ready === true);
    let navigated = false;
    if (ready && sp && 'x' in sp) {
      const pt = { x: sp.x, y: sp.y };
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'load', timeout: 2500 }).then(() => { navigated = true; }).catch(() => {}),
        page.evaluate((p) => (globalThis as unknown as M).__voltusMonitor.syntheticClickAt(p.x, p.y), pt).catch(() => {}),
      ]);
    }
    if (!navigated) {
      // Enter-fallback (coordinate-free): focus the resolved button, press Enter.
      await Promise.all([
        page.waitForNavigation({ waitUntil: 'load', timeout: 2500 }).then(() => { navigated = true; }).catch(() => {}),
        page.evaluate((primary) => {
          const m = (globalThis as unknown as M).__voltusMonitor;
          m.focusControl(primary);
          m.syntheticKey('Enter');
        }, recipe.submit.locator.primary).catch(() => {}),
      ]);
    }
    await inject(page);
    const cs5 = await page.evaluate((r) => (globalThis as unknown as M).__voltusMonitor.checkSuccess(r), recipe as unknown);
    check('operator path: actionability→synthetic click(+Enter fallback) commits', cs5.phase === 'confirmed', `ready=${ready} nav=${navigated} → ${cs5.phase} ${cs5.confirmation ?? ''}`);
  } finally {
    await browser.close();
    mock.kill();
  }

  const failed = results.filter(([, ok]) => !ok).length;
  console.log(`\n${failed === 0 ? '✓ GATE C PASS' : `✗ GATE C FAIL (${failed})`} — ${results.length - failed}/${results.length}`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e: unknown) => {
  console.error('mock-check failed:', e instanceof Error ? e.message : e);
  process.exit(1);
});
