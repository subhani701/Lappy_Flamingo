// F6 live validation — probe each combobox in a form's draft and print the widget
// contract the learner would record. Read-only w.r.t. the recipe; drives the live
// widgets (type + observe + restore), never submits. Handy to confirm the learned
// contract on a real portal, or to diff after a portal redesign.
//
// Usage:  npm run probe -- <portalId> <formId> [csvFile]

import { chromium, type Page } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readCsvOrXlsx } from '../lib/csv.js';
import { portalPaths, resolveCsv } from '../lib/portal-paths.js';
import { probeWidgetContract } from './probe-widget.js';
import { monitorDomBridge } from '../capture/trusted-input.js';
import type { DraftRecipe } from '../../../shared/recipe/recipe.js';

const CDP_URL = process.env['CDP_URL'] ?? 'http://localhost:9222';
const MONITOR_BUNDLE = fileURLToPath(new URL('../../../extension/dist/monitor.js', import.meta.url));

function pickFormTab(pages: Page[]): Page | undefined {
  return pages.find((p) => {
    const url = p.url();
    return url.startsWith('http') && !url.includes('accounts.google.com') && !url.includes('chrome://');
  });
}

async function main(): Promise<void> {
  const [, , portalArg, formArg, csvArg] = process.argv;
  if (!portalArg || !formArg) throw new Error('Usage: npm run probe -- <portalId> <formId> [csvFile]');
  const paths = portalPaths(portalArg, formArg);
  const record = readCsvOrXlsx(resolveCsv(paths.dataDir, csvArg)).rows[0] ?? {};
  const draft = JSON.parse(readFileSync(paths.draft, 'utf8')) as DraftRecipe;

  const browser = await chromium.connectOverCDP(CDP_URL);
  const page = pickFormTab(browser.contexts()[0]?.pages() ?? []);
  if (!page) throw new Error('No portal tab found. Open the form (logged in) in the CDP Chrome.');
  console.log(`Form tab: ${page.url().slice(0, 80)}\n`);

  // Locate controls with the monitor's proximity resolver (same as the run-time).
  await page.evaluate(readFileSync(MONITOR_BUNDLE, 'utf8'));
  await page.evaluate('globalThis.__name = globalThis.__name || function (f) { return f; };');
  const dom = monitorDomBridge(page);

  const combos = draft.steps.filter((s) => s.action === 'combobox');
  if (combos.length === 0) {
    console.log('No combobox steps in this draft — nothing to probe.');
    process.exit(0);
  }
  console.log(`Probing ${combos.length} combobox widget(s) (F6) — types a value, observes, restores:\n`);
  for (const step of combos) {
    const value = step.bindsTo ? String((record as Record<string, unknown>)[step.bindsTo] ?? '') : '';
    const contract = await probeWidgetContract(page, dom, step.locator.primary, value);
    if (contract) {
      console.log(`  ✓ ${step.id.padEnd(24)} container=${contract.optionContainer}${contract.optionRow ? `  row=${contract.optionRow}` : ''}  commit=${contract.commit}`);
    } else {
      console.log(`  · ${step.id.padEnd(24)} no contract learned (run-time will use global heuristics)`);
    }
  }
  process.exit(0);
}

main().catch((error: unknown) => {
  console.error('\nprobe failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
