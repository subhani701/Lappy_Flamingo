// Learner v2 preview (P1) — capture the structured form model and classify every
// control deterministically, WITHOUT the LLM. Shows exactly what the model will be
// given (§6) and how each control was classified (§5), plus a first read on which
// CSV columns have an obvious candidate control. No AI, nothing submitted.
//
// Usage:  npm run model -- <portalId> <formId> [csvFile]

import { chromium, type Page } from 'playwright-core';
import { readCsvOrXlsx } from '../lib/csv.js';
import { extractRawControls } from './extract.js';
import { classifyAll } from '../../../shared/model/form-model.js';
import { portalPaths, resolveCsv } from '../lib/portal-paths.js';

const CDP_URL = 'http://localhost:9222';

async function main(): Promise<void> {
  const [, , portalArg, formArg, csvArg] = process.argv;
  if (!portalArg || !formArg) throw new Error('Usage: npm run model -- <portalId> <formId> [csvFile]');
  const paths = portalPaths(portalArg, formArg);
  const csvPath = resolveCsv(paths.dataDir, csvArg);
  const { schema } = readCsvOrXlsx(csvPath);
  const columns = schema.map((f) => f.field);

  const browser = await chromium.connectOverCDP(CDP_URL);
  const context = browser.contexts()[0];
  if (!context) throw new Error('No browser context — is Chrome running with --remote-debugging-port=9222?');
  const page = pickFormTab(context.pages());
  if (!page) throw new Error('No portal tab found. Open the form (logged in) in that Chrome first.');
  console.log(`Form tab: ${page.url()}\n`);

  const raw = await extractRawControls(page);
  const controls = classifyAll(raw);

  // --- the structured model ---
  console.log(`Structured form model — ${controls.length} controls captured (current state only)`);
  console.log('─'.repeat(96));
  console.log(`  ${'control'.padEnd(34)} ${'widgetClass'.padEnd(20)} ${'action'.padEnd(10)} sec`);
  console.log('─'.repeat(96));
  for (const c of controls) {
    const flag = c.strategy.supported ? ' ' : '⚠';
    const opts = c.options?.length ? ` [${c.options.length} opts]` : '';
    console.log(
      `${flag} ${trunc(c.accessibleName || '(no name)', 34).padEnd(34)} ${c.widgetClass.padEnd(20)} ${c.strategy.action.padEnd(10)} ${trunc(c.section ?? '', 16)}${opts}`,
    );
  }

  // --- class + support breakdown ---
  const byClass = new Map<string, number>();
  let needsSchema = 0;
  for (const c of controls) {
    byClass.set(c.widgetClass, (byClass.get(c.widgetClass) ?? 0) + 1);
    if (!c.strategy.supported) needsSchema++;
  }
  console.log('\nBy widget class: ' + [...byClass.entries()].map(([k, v]) => `${k}×${v}`).join(', '));
  if (needsSchema > 0) console.log(`⚠ ${needsSchema} control(s) need recipe-schema support (button-group / date / radio / file).`);

  // --- rough column coverage (name overlap only; real mapping is the LLM's job) ---
  const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const controlNames = controls.map((c) => norm(c.accessibleName));
  const withCandidate: string[] = [];
  const withoutCandidate: string[] = [];
  for (const col of columns) {
    const words = norm(col.replace(/_/g, ' ')).split(' ').filter((w) => w.length > 2);
    const hit = controlNames.some((n) => words.length > 0 && words.every((w) => n.includes(w)));
    (hit ? withCandidate : withoutCandidate).push(col);
  }
  console.log(`\nCSV columns: ${columns.length}   obvious candidate control: ${withCandidate.length}   none in this state: ${withoutCandidate.length}`);
  if (withoutCandidate.length > 0) {
    console.log('  no candidate in the CURRENT state (conditional / not yet explored / different label):');
    console.log('    ' + withoutCandidate.join(', '));
  }
  console.log('\nNote: this is ONE state. The exploration engine (P2) will reveal conditional controls before mapping.');
  process.exit(0);
}

function trunc(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

function pickFormTab(pages: Page[]): Page | undefined {
  return pages.find((p) => {
    const url = p.url();
    return url.startsWith('http') && !url.includes('accounts.google.com') && !url.includes('chrome://');
  });
}

main().catch((error: unknown) => {
  console.error('\nModel capture failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
