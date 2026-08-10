// Human ratification + commit v1 (design doc §4.1 step 5, §9.4 recipe store).
//
// This is the "human decides" gate. It:
//   1. fills the live form from the draft (you WATCH it) and reads back what held,
//   2. walks you through the draft interactively — drop/rebind mis-mapped fields,
//   3. MANDATORY: you confirm the submit button (a wrong submit is unrecoverable),
//   4. builds the full recipe (v1, createdBy human) + successCheck + healingPolicy,
//   5. validates it against the contract and writes it to portals/<p>/recipes/<f>.json.
//
// Nothing is ever submitted. Usage:  npm run ratify -- <portalId> <formId> [csvFile]

import { chromium, type Page } from 'playwright-core';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { readCsvOrXlsx } from '../lib/csv.js';
import { cdpTrustedInput, monitorDomBridge } from '../capture/trusted-input.js';
import { runComboboxStrategy, runFillStrategy, runSelectByClickStrategy, fieldPresent, inputFor, verifyMatch } from '../../../shared/runtime/widget-strategies.js';
import { portalPaths, resolveCsv } from '../lib/portal-paths.js';
import { commitRecipe, listVersions, nextVersion, readActiveRecipe } from './recipe-store.js';
import { recipeSchema } from '../../../shared/recipe/recipe.js';
import { draftSuccessCheck, type DraftedSuccessCheck } from '../../../shared/runtime/draft-success-check.js';
import type { DraftRecipe, Recipe, Step } from '../../../shared/recipe/recipe.js';

const CDP_URL = 'http://localhost:9222';
const MONITOR_BUNDLE = fileURLToPath(new URL('../../../extension/dist/monitor.js', import.meta.url));

interface Mon {
  __voltusMonitor: {
    probeRecipe: (r: unknown) => { submit: { resolved: boolean; matched?: string }; ready: boolean };
    fillForm: (r: unknown, rec: Record<string, unknown>, o: { dryRun: boolean }) => unknown;
    readBack: (r: unknown) => Array<{ id: string; found: boolean; value: string }>;
    markBaselineDialogs: () => number;
    dismissStrayDialogs: () => { closed: number; remaining: number };
  };
}

async function main(): Promise<void> {
  const [, , portalArg, formArg, csvArg] = process.argv;
  if (!portalArg || !formArg) throw new Error('Usage: npm run ratify -- <portalId> <formId> [csvFile]');
  const paths = portalPaths(portalArg, formArg);
  const csvPath = resolveCsv(paths.dataDir, csvArg);
  const { rows } = readCsvOrXlsx(csvPath);
  const record = rows[0];
  if (!record) throw new Error(`${csvPath} has no rows`);
  const draft = JSON.parse(readFileSync(paths.draft, 'utf8')) as DraftRecipe;

  console.log(`\nRatifying ${portalArg} / ${formArg}  (record row 1 of ${csvPath.split('/').pop()})\n`);

  const browser = await chromium.connectOverCDP(CDP_URL);
  const context = browser.contexts()[0];
  if (!context) throw new Error('No browser context — is Chrome running with --remote-debugging-port=9222?');
  const page = pickFormTab(context.pages());
  if (!page) throw new Error('No portal tab found. Open the form (logged in) in that Chrome first.');
  console.log(`Form tab: ${page.url()}\n`);

  // 1. Fill the form live (you watch), then read back what actually held.
  console.log('Filling the form so you can review it (nothing is submitted) ...');
  const { held, submitMatched } = await fillLive(page, draft, record);

  // 2 & 3. Interactive review.
  const rl = createInterface({ input, output });
  try {
    const steps = await reviewBindings(rl, draft, record, held);

    // §5.2 / invariant #2 HARD GATE: refuse to ratify while any REQUIRED step is
    // unverified. A ✓ that can appear on wrong data is a bug; ratification must
    // not proceed on it. (Conditional required:false fields absent on this row are
    // exempt; a data-less column is exempt.)
    const unverified = steps.filter((s) => {
      if (s.required === false || !s.bindsTo) return false;
      const want = String(record[s.bindsTo] ?? '');
      return want !== '' && !verifyMatch(s, held.get(s.id) ?? '', want);
    });
    if (unverified.length > 0) {
      console.log(`\n⛔ VERIFY GATE (§5.2) — ${unverified.length} required step(s) did NOT verify against the row. Cannot ratify.`);
      for (const s of unverified) {
        console.log(`   ✗ ${s.id} (${s.bindsTo}): wanted "${String(record[s.bindsTo!] ?? '')}", read back "${held.get(s.id) ?? ''}"`);
      }
      console.log('Fix the binding / data / widget strategy, re-run the fill, and ratify only when every required step verifies.');
      return;
    }

    const submit = await confirmSubmit(rl, draft, submitMatched);
    const successCheck = await promptSuccessCheck(rl, draftFromFixtures(paths.portalDir));

    // §9.4 versioned store: this ratification appends the NEXT version, it never
    // overwrites a committed contract. v1 the first time; v(N+1) supersedes v(N).
    const recipesDir = path.dirname(paths.recipe);
    const prior = listVersions(recipesDir, formArg);
    const version = nextVersion(prior);
    const active = readActiveRecipe(paths.recipe);
    if (active) {
      console.log(`\nStore: ${prior.length} version(s) committed (active v${active.version}, ${active.createdBy}). This ratification → v${version}.`);
    }

    // 4. Assemble the full recipe (the parts the model never proposes).
    const recipe: Recipe = recipeSchema.parse({
      portalId: draft.portalId,
      version,
      createdBy: 'human',
      createdAt: nowIso(),
      entryUrl: draft.entryUrl,
      readySelector: draft.readySelector,
      steps,
      submit,
      successCheck,
      healingPolicy: {
        autoHealActions: ['fill', 'select', 'check', 'combobox'],
        neverAutoHeal: ['submit'],
        minConfidence: 0.8,
        retryBudget: 2,
      },
    });

    // 5. Final review gate — print the fully-assembled recipe and flag anything
    // that looks corrupt, so a bad artifact can't reach disk on a blind "y".
    printRecipeSummary(recipe);
    const warns = successCheckWarnings(recipe.successCheck);
    if (warns.length > 0) {
      console.log('\n⚠ successCheck looks off — review before committing:');
      for (const w of warns) console.log(`   - ${w}`);
    }

    // 6. Commit to the versioned store (§9.4) — writes an immutable v<N> artifact
    // and re-points the active pointer the monitor reads.
    const ok = (await rl.question(`\nCommit recipe v${version} to ${path.relative(paths.portalDir, recipesDir)}/ ? (y/N) `)).trim().toLowerCase();
    if (ok !== 'y' && ok !== 'yes') {
      console.log('Not committed.');
      return;
    }
    const result = commitRecipe(recipesDir, formArg, recipe);
    console.log(`\n✓ Committed recipe v${result.version}`);
    console.log(`  version : ${path.relative(paths.portalDir, result.versionPath)}  (immutable)`);
    console.log(`  active  : ${path.relative(paths.portalDir, result.activePath)}  (the monitor reads this)`);
    console.log('  The run-time monitor will now use this recipe (zero LLM calls).');
  } finally {
    rl.close();
  }
  process.exit(0);
}

// --- fill (watchable) ------------------------------------------------------

async function fillLive(
  page: Page,
  draft: DraftRecipe,
  record: Record<string, unknown>,
): Promise<{ held: Map<string, string>; submitMatched: string | null }> {
  await page.evaluate(readFileSync(MONITOR_BUNDLE, 'utf8'));
  await page.evaluate('globalThis.__name = globalThis.__name || function (f) { return f; };');

  const probe = (await page.evaluate((r) => (globalThis as unknown as Mon).__voltusMonitor.probeRecipe(r), draft as unknown)) as {
    submit: { resolved: boolean; matched?: string };
  };
  await page.evaluate(
    (a) => (globalThis as unknown as Mon).__voltusMonitor.fillForm(a.r, a.rec, { dryRun: true }),
    { r: draft as unknown, rec: record as Record<string, unknown> },
  );

  // Text fields (fill) and dropdowns (combobox) are driven with trusted CDP input
  // — the SAME shared strategies the dry-run and operator use. Filled in the
  // recipe's authored order (top-to-bottom, like a person or Playwright).
  const dom = monitorDomBridge(page);
  const wait = (ms: number): Promise<void> => page.waitForTimeout(ms);
  // Trusted input only if a step declares it (§3.1 inputTier) — otherwise the
  // ratification run uses the same synthetic tier the operator will ship with.
  const trusted = draft.steps.some((s) => s.inputTier === 'cdp') ? await cdpTrustedInput(page) : null;
  const valueSteps = draft.steps.filter((s) => s.action === 'combobox' || s.action === 'fill' || s.action === 'select-by-click');
  // Baseline pre-existing dialogs (a form-as-modal is marked here and never dismissed); any modal a
  // step opens mid-fill (e.g. a "+ Create X") is stray and gets closed so the rest stays reachable.
  await page.evaluate(() => (globalThis as unknown as Mon).__voltusMonitor.markBaselineDialogs());
  for (const step of valueSteps) {
    const value = step.bindsTo ? String(record[step.bindsTo] ?? '') : '';
    const io = { input: inputFor(step, trusted, dom), dom, wait };
    // Conditional field (required:false): fill only if the form shows it.
    if (step.required === false && !(await fieldPresent(dom, step.locator.primary, wait))) continue;
    if (step.action === 'combobox') await runComboboxStrategy(step, value, io);
    else if (step.action === 'select-by-click') await runSelectByClickStrategy(step, value, io);
    else await runFillStrategy(step, value, io);
    const guard = (await page.evaluate(() => (globalThis as unknown as Mon).__voltusMonitor.dismissStrayDialogs())) as { closed: number; remaining: number };
    if (guard.closed > 0) { console.log(`   ⚠ "${step.id}" opened ${guard.closed} stray modal(s) — dismissed, continuing.`); await wait(300); }
  }

  await page.waitForTimeout(1200);
  const back = (await page.evaluate((r) => (globalThis as unknown as Mon).__voltusMonitor.readBack(r), draft as unknown)) as Array<{
    id: string;
    value: string;
  }>;
  const held = new Map(back.map((b) => [b.id, b.value]));
  return { held, submitMatched: probe.submit.resolved ? probe.submit.matched ?? '(unnamed)' : null };
}

// --- interactive review ----------------------------------------------------

// The verify state of one step against the row's value (§5.2 / invariant #2).
// `na` = nothing to hold (no data, or a conditional field absent on this row).
function verifyState(step: Step, want: string, got: string): 'verified' | 'unverified' | 'failed' | 'na' {
  if (want === '') return 'na';
  if (got === '') return step.required === false ? 'na' : 'failed';
  return verifyMatch(step, got, want) ? 'verified' : 'unverified';
}

async function reviewBindings(
  rl: ReturnType<typeof createInterface>,
  draft: DraftRecipe,
  record: Record<string, unknown>,
  held: Map<string, string>,
): Promise<Step[]> {
  // §5.2 / invariant #2: a ✓ must mean READ-BACK MATCHED the row's value — never
  // merely "the field is non-empty". Three states, failures sort to the top.
  console.log('\nField review — verify state (✓ verified · ~ FILLED-BUT-UNVERIFIED · ✗ FAILED):');
  console.log('─'.repeat(78));
  const rows = draft.steps
    .map((s) => ({ s, want: s.bindsTo ? String(record[s.bindsTo] ?? '') : '', got: held.get(s.id) ?? '' }))
    .map((r) => ({ ...r, state: verifyState(r.s, r.want, r.got) }));
  const order = { failed: 0, unverified: 1, verified: 2, na: 3 } as const;
  for (const r of [...rows].sort((a, b) => order[a.state] - order[b.state])) {
    const mark = r.state === 'verified' ? '✓' : r.state === 'unverified' ? '~' : r.state === 'failed' ? '✗' : '·';
    const tag = r.state === 'unverified' ? '  ⚠ FILLED BUT UNVERIFIED' : r.state === 'failed' ? '  ⚠ FAILED' : '';
    console.log(`  ${mark} ${r.s.id.padEnd(22)} ${(r.s.bindsTo ?? '—').padEnd(20)} ${r.s.action.padEnd(9)} held: "${r.got}"${tag}`);
  }
  console.log('─'.repeat(78));
  console.log('Data columns: ' + Object.keys(record).join(', '));

  let steps: Step[] = draft.steps.map((s) => ({ ...s }));

  const drop = (await rl.question('\nDrop any steps? (comma-separated ids, or blank to keep all): ')).trim();
  if (drop) {
    const ids = new Set(drop.split(',').map((x) => x.trim()));
    steps = steps.filter((s) => !ids.has(s.id));
    console.log(`  dropped: ${[...ids].join(', ')}`);
  }

  const rebind = (await rl.question('Rebind any steps? (id=Column_Name, comma-separated, or blank): ')).trim();
  if (rebind) {
    for (const pair of rebind.split(',')) {
      const [id, col] = pair.split('=').map((x) => x.trim());
      const step = steps.find((s) => s.id === id);
      if (step && col && col in record) {
        step.bindsTo = col;
        console.log(`  ${id} → ${col}`);
      } else {
        console.log(`  skipped "${pair}" (unknown step or column)`);
      }
    }
  }
  return steps;
}

async function confirmSubmit(
  rl: ReturnType<typeof createInterface>,
  draft: DraftRecipe,
  submitMatched: string | null,
): Promise<Recipe['submit']> {
  // Fold the info lines INTO the readline prompt. Printing them with console.log
  // and then calling rl.question separately let readline's prompt render out of
  // order against buffered/type-ahead input (that corrupted a committed recipe).
  const header =
    '\nSUBMIT — this is the one unrecoverable action. Confirm it explicitly.\n' +
    `  recipe submit locator : ${draft.submit.locator.primary}\n` +
    `  resolves on the page to: ${submitMatched ?? 'NOTHING (does not resolve!)'}\n`;

  // Mandatory: loop until the human confirms or supplies a locator.
  let first = true;
  for (;;) {
    const q = (first ? header : '') + '  Is this the correct submit button? (y = confirm / paste a new locator): ';
    first = false;
    const ans = (await rl.question(q)).trim();
    console.log(`    → captured: "${ans}"`);
    if (ans.toLowerCase() === 'y' || ans.toLowerCase() === 'yes') {
      if (!submitMatched) {
        console.log('  It does not resolve — cannot confirm a submit that is not on the page. Paste a locator.');
        continue;
      }
      return { locator: draft.submit.locator, idempotent: false };
    }
    if (ans.startsWith('getByRole:') || ans.startsWith('getByLabel:') || ans.startsWith('css:') || ans.startsWith('xpath:')) {
      return { locator: { primary: ans, fallbacks: [] }, idempotent: false };
    }
    console.log('  Please type "y" to confirm, or paste a locator like getByRole:button[name="Submit"].');
  }
}

// One question, one echoed answer. Applying a default and echoing the RESULT is
// what makes a swallowed/duplicated line visible instead of silently committed.
async function askDefault(rl: ReturnType<typeof createInterface>, prompt: string, def: string): Promise<string> {
  const ans = (await rl.question(prompt)).trim();
  const val = ans || def;
  console.log(`    → captured: "${val}"`);
  return val;
}

// Draft a successCheck from captured pages (§5.2, Phase E) if a confirmation
// fixture exists — the "second map-fields pass". Returns null if none captured.
function draftFromFixtures(portalDir: string): DraftedSuccessCheck | null {
  const dir = path.join(portalDir, 'fixtures', 'success');
  const text = (f: string): string | null => {
    try {
      return readFileSync(path.join(dir, f), 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    } catch {
      return null;
    }
  };
  const confirmed = text('confirmed.html');
  if (!confirmed) return null;
  const failures = ['error-banner.html', 'no-confirmation.html'].map(text).filter((x): x is string => Boolean(x));
  return draftSuccessCheck(confirmed, failures);
}

async function promptSuccessCheck(rl: ReturnType<typeof createInterface>, drafted: DraftedSuccessCheck | null): Promise<Recipe['successCheck']> {
  if (drafted) {
    console.log('\nSuccess check (§5.2) — DRAFTED from the captured confirmation page (confirm or override):');
    for (const n of drafted.notes) console.log(`  · ${n}`);
  } else {
    console.log('\n⚠ Success check (§5.2) — NO confirmation fixture (fixtures/success/confirmed.html) — using unsafe placeholder defaults.');
    console.log('  Capture a real confirmation page and re-run; the placeholder "confirms" almost any page (§5.2 violation).');
  }
  const dReadFrom = drafted?.readFrom ?? 'css:body';
  const dRegex = drafted?.confirmationRegex ?? '.+';
  const dMust = (drafted?.mustContainText ?? []).join(', ');
  const dErr = (drafted?.errorMarkers ?? []).join(', ');
  const readFrom = await askDefault(rl, `  Where does confirmation text appear? [${dReadFrom}]: `, dReadFrom);
  const confirmationRegex = await askDefault(rl, `  Confirmation pattern (regex) [${dRegex}]: `, dRegex);
  const must = await askDefault(rl, `  Words that MUST appear [${dMust || 'blank'}]: `, dMust);
  const errs = await askDefault(rl, `  Error markers that mean FAILURE [${dErr || 'blank'}]: `, dErr);
  return {
    confirmationRegex,
    readFrom,
    mustContainText: must ? must.split(',').map((x) => x.trim()).filter(Boolean) : [],
    errorMarkers: errs ? errs.split(',').map((x) => x.trim()).filter(Boolean) : [],
  };
}

// --- final review gate -----------------------------------------------------

// The whole artifact, on screen, before it is written. The human confirms THIS,
// not an unseen file.
function printRecipeSummary(recipe: Recipe): void {
  console.log('\nFinal recipe to be committed — review every line:');
  console.log('─'.repeat(72));
  console.log(`  version   : ${recipe.version}    createdBy: ${recipe.createdBy}`);
  console.log(`  ready     : ${recipe.readySelector}`);
  console.log(`  steps     : ${recipe.steps.length}`);
  for (const s of recipe.steps) {
    console.log(`     - ${s.id.padEnd(20)} ${s.action.padEnd(9)} ${s.bindsTo ?? '—'}`);
  }
  console.log(`  submit    : ${recipe.submit.locator.primary}`);
  const sc = recipe.successCheck;
  console.log('  successCheck:');
  console.log(`     readFrom          : ${sc.readFrom}`);
  console.log(`     confirmationRegex : ${sc.confirmationRegex}`);
  console.log(`     mustContainText   : [${sc.mustContainText.join(', ')}]`);
  console.log(`     errorMarkers      : [${sc.errorMarkers.join(', ')}]`);
  console.log('─'.repeat(72));
}

// Cheap semantic sanity on successCheck (the schema only checks it's a string).
// Catches the input-race failure: a prompt line or shell line captured as an answer.
function successCheckWarnings(sc: Recipe['successCheck']): string[] {
  const w: string[] = [];
  if (!/^(css:|xpath:|getBy)/.test(sc.readFrom)) {
    w.push(`readFrom "${sc.readFrom}" is not a selector (expected css:/xpath:/getBy…)`);
  }
  if (sc.readFrom.length > 120 || sc.confirmationRegex.length > 120) {
    w.push('a value is suspiciously long — did a prompt/shell line get captured?');
  }
  try {
    new RegExp(sc.confirmationRegex);
  } catch {
    w.push(`confirmationRegex "${sc.confirmationRegex}" is not a valid regex`);
  }
  return w;
}

// --- helpers ---------------------------------------------------------------

function pickFormTab(pages: Page[]): Page | undefined {
  return pages.find((p) => {
    const url = p.url();
    return url.startsWith('http') && !url.includes('accounts.google.com') && !url.includes('chrome://');
  });
}

// createdAt — an absolute ISO timestamp for provenance.
function nowIso(): string {
  return new Date().toISOString();
}

main().catch((error: unknown) => {
  console.error('\nRatify failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
