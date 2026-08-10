// The learner, end to end (design doc §4). Portal-agnostic.
//
// Attaches to Chrome over CDP, finds the form tab the developer has open (after
// logging in — §6.4 attended exploration), captures and normalizes it, reads
// the record schema from a CSV, and asks the backend to draft a recipe mapping
// the form's fields onto the record fields.
//
// It also SAVES the raw capture as a Layer 1 fixture (§7.1) — so learning and
// fixture capture are the same session; no layer is skipped. Nothing is
// submitted; the draft is for a human to review (§4.1 step 5).
//
// Usage:  npm run learn -- <portalId> <formId> [csvFile]
//   portalId : the portal folder under portals/
//   formId   : names the outputs — fixtures/<formId>.aria.txt, drafts/<formId>.json
//   csvFile  : which CSV in portals/<portalId>/data/ to read the record schema
//              from. Optional when data/ holds exactly one CSV.

import { chromium, type Page } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { normalizeSnapshot, renderForPrompt } from '../lib/normalize.js';
import { readCsvOrXlsx } from '../lib/csv.js';
import { portalPaths, resolveCsv, PORTALS_DIR } from '../lib/portal-paths.js';
import type { DraftRecipe, RecordField } from '../../../shared/recipe/recipe.js';

const CDP_URL = 'http://localhost:9222';
const BACKEND = 'http://localhost:4100';

interface MapFieldsResponse {
  ok: boolean;
  draft?: DraftRecipe;
  error?: string;
}

async function main(): Promise<void> {
  const [, , portalArg, formArg, csvArg] = process.argv;
  if (!portalArg || !formArg) {
    throw new Error(
      'Usage: npm run learn -- <portalId> <formId> [csvFile]\n' +
        'Put the CSV in portals/<portalId>/data/ ; outputs go to fixtures/ and drafts/.',
    );
  }
  const portalId = portalArg;
  const formId = formArg;
  const paths = portalPaths(portalId, formId);
  const csvPath = resolveCsv(paths.dataDir, csvArg);

  // 1. Read the record schema + first row from the chosen CSV.
  const { schema, rows } = readCsvOrXlsx(csvPath);
  if (schema.length === 0) throw new Error(`${csvPath} has no rows`);
  console.log(`Portal: ${portalId}   Form: ${formId}`);
  console.log(`Read ${rows.length} record(s), ${schema.length} fields from ${path.relative(PORTALS_DIR, csvPath)}`);
  console.log(`  observed types: ${summariseTypes(schema)}`);

  // 2. Attach and find the form tab the developer has open.
  console.log(`\nConnecting to Chrome over CDP at ${CDP_URL} ...`);
  const browser = await chromium.connectOverCDP(CDP_URL);
  const context = browser.contexts()[0];
  if (!context) throw new Error('No browser context — is Chrome running with --remote-debugging-port=9222?');

  const page = pickFormTab(context.pages());
  if (!page) {
    throw new Error(
      'No portal tab found. Open your enquiry form in that Chrome (an http/https page, not a Google or chrome:// page) and log in first.',
    );
  }
  console.log(`Form tab:  ${page.url()}`);

  // 3. Capture, normalize, and persist the fixture (Layer 1, §7.1).
  console.log('\nCapturing and normalizing the form ...');
  const raw = await page.locator('body').ariaSnapshot();
  const form = normalizeSnapshot(raw);
  console.log(
    `  ${form.fields.length} fields, ${form.submitCandidates.length} submit candidate(s), sections [${form.sections.join(', ')}]`,
  );

  const fixturePath = saveFixture(paths.fixture, raw);
  console.log(`  saved fixture → ${fixturePath}`);

  // 4. Ask the backend to draft a recipe (the ONE AI call, §4.1 step 3).
  console.log('\nAsking the backend to draft a recipe (this calls the model) ...\n');
  const response = await fetch(`${BACKEND}/map-fields`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      snapshot: renderForPrompt(form),
      portalId,
      recordSchema: schema,
      submitCandidates: form.submitCandidates,
    }),
  });

  const data = (await response.json()) as MapFieldsResponse;
  if (!data.ok || !data.draft) {
    console.error('map-fields failed:\n\n' + (data.error ?? 'unknown error'));
    process.exit(1);
  }

  console.log('DRAFT RECIPE (not yet reviewed, not yet saved as a recipe):');
  console.log('─'.repeat(60));
  console.log(JSON.stringify(data.draft, null, 2));
  console.log('─'.repeat(60));

  // Persist the draft so the next step (dry-run, §4.1 step 4) can consume it.
  const draftPath = saveDraft(paths.draft, data.draft);
  console.log(`\n${data.draft.steps.length} steps drafted. Draft saved → ${draftPath}`);
  console.log(`Next: dry-run it on the form (§4.1 step 4):  npm run dryrun -- ${portalId} ${formId}`);

  process.exit(0);
}

// The developer's real portal tab: an http(s) page that is not a browser
// first-run or Google sign-in page.
function pickFormTab(pages: Page[]): Page | undefined {
  return pages.find((p) => {
    const url = p.url();
    if (!url.startsWith('http')) return false;
    if (url.includes('accounts.google.com') || url.includes('chrome://')) return false;
    return true;
  });
}

function saveFixture(file: string, snapshot: string): string {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, snapshot, 'utf8');
  return file;
}

function saveDraft(file: string, draft: DraftRecipe): string {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(draft, null, 2), 'utf8');
  return file;
}

function summariseTypes(schema: RecordField[]): string {
  const counts = new Map<string, number>();
  for (const f of schema) counts.set(f.type, (counts.get(f.type) ?? 0) + 1);
  return [...counts].map(([t, n]) => `${n} ${t}`).join(', ');
}

main().catch((error: unknown) => {
  console.error('\nLearn failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
