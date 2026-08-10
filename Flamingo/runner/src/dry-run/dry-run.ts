// Dry-run validation (design doc §4.1 step 4, §7.3 Layer 3 "read-only").
//
// Takes the draft the learner saved, attaches to the developer's Chrome, injects
// the SAME monitor the operator runs, and:
//   1. PROBES every locator read-only — resolves each step's locator AND the
//      submit locator, reporting what each matched. Nothing is clicked, so a
//      wrong submit (the logo) is exposed, never triggered.
//   2. DRY-FILLS the form with the first CSV record — fills fields, STOPS before
//      submit — so the developer can visually confirm the result.
//
// It never submits and never clicks the submit button. The form is left filled
// for a human to eyeball before ratifying (§4.1 step 5).
//
// Usage:  npm run dryrun -- [portalId] [csvPath]

import { chromium, type Page } from 'playwright-core';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { readCsvOrXlsx } from '../lib/csv.js';
import { writeDryRunReport } from '../lib/artifacts.js';
import { cdpTrustedInput, monitorDomBridge } from '../capture/trusted-input.js';
import { runComboboxStrategy, runFillStrategy, runSelectByClickStrategy, verifyMatch, fieldPresent, inputFor } from '../../../shared/runtime/widget-strategies.js';
import { portalPaths, resolveCsv } from '../lib/portal-paths.js';
import type { DraftRecipe } from '../../../shared/recipe/recipe.js';

// The monitor runs in the browser (DOM types); over page.evaluate it returns
// plain JSON. The runner (Node) only needs these structural shapes — mirrors of
// the monitor's RecipeProbe / FillResult, without pulling in DOM lib.
interface LocatorProbe {
  id: string;
  action?: string;
  target: string;
  resolved: boolean;
  matched?: string;
  usedFallback?: boolean;
}
interface RecipeProbe {
  ready: boolean;
  readySelector: string;
  steps: LocatorProbe[];
  submit: LocatorProbe;
}
interface StepResult {
  id: string;
  action: string;
  ok: boolean;
  value?: string;
  note?: string;
  drift?: boolean;
  tier?: string;
}
interface FillResult {
  ok: boolean;
  phase: 'filled' | 'submitted' | 'halted';
  steps: StepResult[];
  reason?: string;
}
interface ReadBack {
  id: string;
  found: boolean;
  value: string;
}

const CDP_URL = 'http://localhost:9222';
const MONITOR_BUNDLE = fileURLToPath(new URL('../../../extension/dist/monitor.js', import.meta.url));

async function main(): Promise<void> {
  const [, , portalArg, formArg, csvArg] = process.argv;
  if (!portalArg || !formArg) throw new Error('Usage: npm run dryrun -- <portalId> <formId> [csvFile]');
  const portalId = portalArg;
  const formId = formArg;
  const paths = portalPaths(portalId, formId);
  const csvPath = resolveCsv(paths.dataDir, csvArg);

  // 1. The record that will drive the fill: the first row of the chosen CSV.
  const { rows } = readCsvOrXlsx(csvPath);
  const record = rows[0];
  if (!record) throw new Error(`${csvPath} has no rows`);

  // 2. Load the draft the learner saved for this form.
  const draftPath = paths.draft;
  let draft: DraftRecipe;
  try {
    draft = JSON.parse(readFileSync(draftPath, 'utf8')) as DraftRecipe;
  } catch {
    throw new Error(`No draft at ${draftPath}. Run "npm run learn -- ${portalId} ${formId}" first.`);
  }

  // 3. Attach and find the form tab.
  console.log(`Portal: ${portalId}   Form: ${formId}`);
  console.log(`Connecting to Chrome over CDP at ${CDP_URL} ...`);
  const browser = await chromium.connectOverCDP(CDP_URL);
  const context = browser.contexts()[0];
  if (!context) throw new Error('No browser context — is Chrome running with --remote-debugging-port=9222?');

  const page = pickFormTab(context.pages());
  if (!page) throw new Error('No portal tab found. Open your enquiry form (logged in) in that Chrome first.');
  console.log(`Form tab:  ${page.url()}`);

  // 4. Inject the operator's real monitor bundle. Evaluating the source (rather
  // than adding a <script>) runs via CDP and is not blocked by the page's CSP.
  const monitorSource = readFileSync(MONITOR_BUNDLE, 'utf8');
  await page.evaluate(monitorSource);
  // tsx/esbuild wraps inner functions with a `__name` helper that isn't shipped
  // to the page; define a no-op so serialized widget helpers resolve it.
  await page.evaluate('globalThis.__name = globalThis.__name || function (f) { return f; };');

  // 5a. Read-only probe — the core diagnostic.
  const probe = (await page.evaluate(
    (r) => (globalThis as unknown as VoltusWindow).__voltusMonitor.probeRecipe(r),
    draft as unknown,
  )) as RecipeProbe;
  printProbe(probe);

  // 5b. Dry-fill for visual confirmation (fills, stops before submit).
  const fill = (await page.evaluate(
    (args) => (globalThis as unknown as VoltusWindow).__voltusMonitor.fillForm(args.draft, args.record, { dryRun: true }),
    { draft: draft as unknown, record: record as Record<string, unknown> },
  )) as FillResult;

  // 5b-2. Custom widgets: `combobox` steps the monitor deferred are driven here
  // through the SHARED strategy over trusted CDP input — the same sequence the
  // operator extension will run via chrome.debugger. Read-back verify decides ok.
  // Text fields (fill) and dropdowns (combobox) are driven with trusted CDP input
  // — the same shared strategy the operator ships. Native selects/checkboxes were
  // handled by the monitor above.
  const dom = monitorDomBridge(page);
  const wait = (ms: number): Promise<void> => page.waitForTimeout(ms);
  // Open a trusted CDP input session ONLY if some step declares inputTier "cdp".
  // When no step does, this dry-run drives the form with exactly the powers a
  // content script has — so the result is a direct measurement of whether the
  // doc's pure-extension operator (§9.1) can fill this form.
  const needsTrusted = draft.steps.some((s) => s.inputTier === 'cdp');
  const trusted = needsTrusted ? await cdpTrustedInput(page) : null;
  console.log(`\nInput tier: ${needsTrusted ? 'MIXED — some steps declare cdp (trusted)' : 'SYNTHETIC ONLY — no trusted input, content-script equivalent'}`);
  // Fill in the recipe's authored order — top-to-bottom, exactly as a person or
  // a Playwright script would. Organization Name is a creatable field committed
  // with type-and-enter, so it holds in place without going last.
  const valueSteps = draft.steps.filter((s) => s.action === 'combobox' || s.action === 'fill' || s.action === 'select-by-click');
  // Baseline the dialogs that are open BEFORE we fill — if the target form itself is a modal it is
  // marked here and never dismissed. Any dialog that appears DURING the fill (e.g. a control that
  // opened a "+ Create X" modal over the form) is stray and will be closed so the rest stays reachable.
  const baselineDialogs = (await page.evaluate(() => (globalThis as unknown as VoltusWindow).__voltusMonitor.markBaselineDialogs())) as number;
  if (baselineDialogs > 0) console.log(`(the form appears to be a modal — ${baselineDialogs} baseline dialog(s) marked, they will NOT be dismissed)`);
  for (const step of valueSteps) {
    const value = step.bindsTo ? String((record as Record<string, unknown>)[step.bindsTo] ?? '') : '';
    const io = { input: inputFor(step, trusted, dom), dom, wait };
    const tier = step.inputTier ?? 'native';

    // Conditional field (required:false): fill only if the form actually shows
    // it (External Person / Internal Person swap on Source). Absent → skip.
    if (step.required === false && !(await fieldPresent(dom, step.locator.primary, wait))) {
      const skip: StepResult = { id: step.id, action: step.action, ok: true, note: 'conditional field not shown — skipped' };
      const k = fill.steps.findIndex((s) => s.id === step.id);
      if (k >= 0) fill.steps[k] = skip;
      else fill.steps.push(skip);
      continue;
    }

    const result =
      step.action === 'combobox'
        ? await runComboboxStrategy(step, value, io)
        : step.action === 'select-by-click'
          ? await runSelectByClickStrategy(step, value, io)
          : await runFillStrategy(step, value, io);
    const merged: StepResult = {
      id: step.id,
      action: step.action,
      ok: result.ok,
      value: result.ok ? result.actual || value : undefined,
      note: result.ok ? undefined : result.note,
      tier,
    };
    const idx = fill.steps.findIndex((s) => s.id === step.id);
    if (idx >= 0) fill.steps[idx] = merged;
    else fill.steps.push(merged);

    // A step may have opened a stray modal over the form (a creatable combobox committing a
    // "+ Create X", a picker that opens a dialog). Close it so the remaining fields stay reachable
    // — the whole run no longer dies at the first accidental modal. The form-as-modal is baselined
    // above and untouched.
    const guard = (await page.evaluate(() => (globalThis as unknown as VoltusWindow).__voltusMonitor.dismissStrayDialogs())) as { closed: number; remaining: number };
    if (guard.closed > 0) {
      console.log(`   ⚠ "${step.id}" opened ${guard.closed} stray modal(s) — dismissed, continuing.${guard.remaining ? ` (${guard.remaining} still open)` : ''}`);
      await wait(300);
    }
  }
  printFill(fill);

  // 5c. Persistence check — a fill can be accepted by the DOM yet reverted by
  // the framework (a custom autocomplete that clears its own text, a control
  // reset on re-render). Let React settle, then read back what ACTUALLY holds.
  await page.waitForTimeout(1200);
  const held = (await page.evaluate(
    (r) => (globalThis as unknown as VoltusWindow).__voltusMonitor.readBack(r),
    draft as unknown,
  )) as ReadBack[];
  const persisted = printPersistence(draft, record as Record<string, unknown>, held);

  console.log('\n' + '─'.repeat(60));
  console.log('DRY-RUN COMPLETE — nothing was submitted, submit was never clicked.');
  console.log(`${persisted.held}/${persisted.total} fields actually hold their value after the form settled.`);
  if (persisted.reverted.length > 0) {
    console.log(`Did NOT persist: ${persisted.reverted.join(', ')} — these need real widget interaction (custom dropdowns).`);
  }

  // Persist the canonical Dry-Run Report artifact (§4.1 step 4 evidence for ratification).
  const reportName = writeDryRunReport(portalId, formId, {
    ranAt: new Date().toISOString(),
    fieldsHeld: persisted.held,
    fieldsTotal: persisted.total,
    reverted: persisted.reverted,
    readBack: held,
    submitted: false,
  });
  console.log(`Dry-run report → portals/${portalId}/artifacts/${formId}/${reportName}`);
  process.exit(0);
}

interface VoltusWindow {
  __voltusMonitor: {
    probeRecipe: (r: unknown) => RecipeProbe;
    fillForm: (r: unknown, rec: Record<string, unknown>, o: { dryRun: boolean }) => FillResult;
    readBack: (r: unknown) => ReadBack[];
    markBaselineDialogs: () => number;
    dismissStrayDialogs: () => { closed: number; remaining: number };
  };
}

// Honest post-settle report: expected vs what the control actually holds now.
function printPersistence(
  draft: DraftRecipe,
  record: Record<string, unknown>,
  held: ReadBack[],
): { total: number; held: number; reverted: string[] } {
  console.log('\nPersistence check (after the form settled)');
  console.log('─'.repeat(60));
  const byId = new Map(held.map((h) => [h.id, h]));
  const reverted: string[] = [];
  let total = 0;
  let ok = 0;

  for (const step of draft.steps) {
    const raw = step.bindsTo === undefined ? undefined : record[step.bindsTo];
    const expected = step.action === 'check' ? (raw ? 'Yes' : 'No') : String(raw ?? '');
    if (expected === '' || expected === 'No') {
      console.log(`  ·  ${step.id.padEnd(22)} (no value to hold)`);
      continue;
    }
    const entry = byId.get(step.id);
    // Conditional field (required:false) the form didn't show → not applicable.
    if (step.required === false && (!entry || entry.found === false)) {
      console.log(`  ·  ${step.id.padEnd(22)} (conditional field not shown)`);
      continue;
    }
    total++;
    const actual = entry?.value ?? '';
    // Honor the step's verify contract (incl. normalize:'digits' for masked fields).
    const good = actual !== '' && verifyMatch(step, actual, expected);
    if (good) ok++;
    else reverted.push(step.id);
    const shown = entry?.found === false ? '(field not on page)' : `now "${actual}"`;
    console.log(`  ${good ? '✓' : '✗'} ${step.id.padEnd(22)} expected "${expected}"   ${shown}`);
  }
  return { total, held: ok, reverted };
}

function printProbe(probe: RecipeProbe): void {
  const mark = probe.ready ? '✓' : '✗';
  console.log('\nLocator resolution (read-only probe)');
  console.log('─'.repeat(60));
  console.log(`ready check  ${mark}  ${probe.readySelector}${probe.ready ? '' : '   → NOT FOUND'}`);
  console.log('');

  let hits = 0;
  for (const p of probe.steps) {
    if (p.resolved) hits++;
    console.log(line(p));
  }
  console.log('');
  console.log(line(probe.submit));

  console.log('');
  console.log(`${hits}/${probe.steps.length} step locators resolved.` + (probe.submit.resolved ? '' : '  ⚠ submit did NOT resolve.'));
  if (probe.submit.resolved) {
    console.log(`Submit resolves to ${probe.submit.matched} — confirm this is the real submit, not a look-alike.`);
  }
}

function line(p: LocatorProbe): string {
  const status = p.resolved ? '✓' : '✗';
  const id = p.id.padEnd(22);
  const target = p.target.padEnd(42);
  const matched = p.resolved ? `→ ${p.matched}${p.usedFallback ? '  (via fallback — drift)' : ''}` : '→ miss';
  return `  ${status} ${id} ${target} ${matched}`;
}

function printFill(fill: FillResult): void {
  console.log('\nDry-fill (fields only — stops before submit)');
  console.log('─'.repeat(60));
  if (fill.phase === 'halted') {
    console.log(`HALTED: ${fill.reason}`);
  }
  for (const s of fill.steps) {
    const status = s.ok ? '✓' : '✗';
    const shown = s.value !== undefined ? `= ${s.value}` : s.note ? `(${s.note})` : '';
    const tier = s.tier ? `[${s.tier}]`.padEnd(10) : ''.padEnd(10);
    console.log(`  ${status} ${s.id.padEnd(22)} ${s.action.padEnd(8)} ${tier} ${shown}${s.drift ? '  (drift)' : ''}`);
  }
}

function pickFormTab(pages: Page[]): Page | undefined {
  return pages.find((p) => {
    const url = p.url();
    if (!url.startsWith('http')) return false;
    if (url.includes('accounts.google.com') || url.includes('chrome://')) return false;
    return true;
  });
}

main().catch((error: unknown) => {
  console.error('\nDry-run failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
