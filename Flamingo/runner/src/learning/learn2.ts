// Learner v2 (§4, LEARNER-V2-DESIGN P1) — structured, coverage-gated learning.
//
//   extract (deterministic)  →  classify (deterministic)  →  bind (LLM, backend)
//   →  assemble (deterministic)  →  coverage gate (deterministic)  →  draft.
//
// vs v1 (learn.ts): the model is captured as structured, pre-classified controls
// (not aria text); the LLM only BINDS column→control; and EVERY CSV column is
// accounted for (mapped / pending / unmatched) with a coverage gate — nothing is
// silently dropped. Still one state (the exploration engine, P2, comes next).
//
// Usage:  npm run learn2 -- <portalId> <formId> [csvFile]

import { chromium, type Page } from 'playwright-core';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { monitorDomBridge } from '../capture/trusted-input.js';
import { readCsvOrXlsx } from '../lib/csv.js';
import { extractRawControls, extractFormMeta, discoverFrameFields } from '../capture/extract.js';
import { exploreForm } from '../exploration/explore.js';
import { probeWidgetContract } from '../exploration/probe-widget.js';
import { classifyAll, assignIds } from '../../../shared/model/form-model.js';
import type { AgentBindingProposal } from '../../../shared/agent/learning-agent-contract.js';
import { portalPaths, resolveCsv } from '../lib/portal-paths.js';
import { acquireLearnLock } from '../lib/learn-lock.js';
import { draftRecipeSchema } from '../../../shared/recipe/recipe.js';
import { inferRules } from '../../../shared/exploration/rule-inference.js';
import { buildUFM, type UfmControlInput } from '../../../shared/model/unified-form-model.js';
import { compileRecipe, type Binding, type CompileReport, type CompileError } from '../../../shared/recipe/compiler.js';

const CDP_URL = 'http://localhost:9222';
const BACKEND = process.env['BACKEND'] ?? 'http://localhost:4100';
const MONITOR_BUNDLE = fileURLToPath(new URL('../../../extension/dist/monitor.js', import.meta.url));

async function main(): Promise<void> {
  const [, , portalArg, formArg, csvArg] = process.argv;
  if (!portalArg || !formArg) throw new Error('Usage: npm run learn2 -- <portalId> <formId> [csvFile]');
  const paths = portalPaths(portalArg, formArg);
  // Throws if another learn run for this form is already in progress. Released
  // automatically on process exit (success, error, or an uncaught throw) — see
  // acquireLearnLock's internal `process.once('exit', ...)`.
  acquireLearnLock(`${paths.draft}.lock`, formArg);
  const csvPath = resolveCsv(paths.dataDir, csvArg);
  const { schema, rows } = readCsvOrXlsx(csvPath);
  const columns = schema.map((f) => f.field);
  const record = rows[0] ?? {};
  console.log(`Portal: ${portalArg}   Form: ${formArg}   Columns: ${columns.length}\n`);

  // 1. Structured capture + deterministic classification.
  const browser = await chromium.connectOverCDP(CDP_URL);
  const context = browser.contexts()[0];
  if (!context) throw new Error('No browser context — is Chrome running with --remote-debugging-port=9222?');
  const page = pickFormTab(context.pages());
  if (!page) throw new Error('No portal tab found. Open the form (logged in) in that Chrome first.');
  console.log(`Form tab: ${page.url()}\n`);

  // Active state exploration (F3): drive the form into its reachable states
  // (open Add-row sections, toggle conditional blocks) and merge the revealed
  // controls before mapping — so repeatable/conditional columns get captured
  // instead of silently unmatched. Reversible clicks only, never submit.
  // EXPLORE=0 falls back to a single-state snapshot.
  let raw;
  if (process.env['EXPLORE'] === '0') {
    raw = await extractRawControls(page);
  } else {
    const ex = await exploreForm(page);
    raw = ex.controls;
    if (ex.reveals.length > 0) {
      console.log(`Explored: drove ${ex.reveals.length} affordance(s):`);
      for (const r of ex.reveals) console.log(`   + ${r.trigger} (${r.kind}) → ${r.revealed.length} control(s): ${r.revealed.slice(0, 6).join(', ')}`);
    }
  }
  const meta = await extractFormMeta(page);
  const controls = assignIds(classifyAll(raw));
  console.log(`Captured ${controls.length} controls · heading "${meta.heading}" · submit "${meta.submitName}"`);

  // Discovery-only (see extract.ts's discoverFrameFields doc comment): report
  // fields living inside a frame, but never feed them into the bindable model —
  // the extension has no cross-frame reach at replay time yet.
  const frameFields = await discoverFrameFields(page);
  if (frameFields.length > 0) {
    const total = frameFields.reduce((n, f) => n + f.fieldCount, 0);
    console.log(`\n⚠ ${total} field(s) found inside ${frameFields.length} frame(s) — NOT captured as bindable (the runtime cannot reach into a frame yet):`);
    for (const f of frameFields) console.log(`   · ${f.frameUrl}: ${f.fieldCount} field(s), e.g. ${f.sampleNames.slice(0, 3).join(', ')}`);
  }

  // 2. LLM binding (the ONLY AI step): column → controlId. Binds against the
  // UFM's own control ids (its locator string, see unified-form-model.ts's
  // mergeObservations), not the pre-UFM assignIds() sequence — so `bindControls`
  // must be built from `ufm.controls`, after G5, not from `controls` directly.

  // G4 — rule inference from structural exploration edges. exploreForm (F3, the
  // explorer this pipeline uses) doesn't produce G3-shaped StructuralEdge[], so
  // this is a degenerate/empty rule model: every control lands as presence:'always'.
  // Conditional-field/dependency detection for this pipeline is exactly the gap
  // the extension-native G3 port (background.ts's startLearn) now closes — this
  // CDP pipeline is intentionally not being extended to match it here.
  const ruleModel = inferRules({ edges: [] }, `${portalArg}/${formArg}`);

  // G5 — fold the classified controls into the Unified Form Model, carrying
  // through everything F6 will still attach below (widgetContract survives
  // because it's mutated on the SAME `controls` array these UfmControlInputs
  // are read from, before this point in a single-state pipeline — but F6 runs
  // AFTER binding here, so contracts are attached post-hoc, see below).
  const toUfmInput = (): UfmControlInput[] =>
    controls.map((c) => ({
      locator: c.locator,
      locatorFallbacks: c.locatorFallbacks,
      accessibleName: c.accessibleName,
      widgetClass: c.widgetClass,
      required: c.required,
      disabled: c.disabled,
      options: c.options,
      widgetContract: c.widgetContract,
      verify: c.strategy.verify,
      group: c.group,
    }));
  let ufm = buildUFM({ portalId: portalArg, formId: formArg, controls: toUfmInput(), baseLocators: controls.map((c) => c.locator), rules: ruleModel });

  console.log('Asking the backend to bind columns to controls (the model) ...');
  const reply = (await postJson(`${BACKEND}/map-model`, {
    schemaVersion: '1.0',
    portalId: portalArg,
    formId: formArg,
    formModel: ufm,
    recordSchema: schema,
  })) as { ok: boolean; blocked?: boolean; notice?: string; proposal?: AgentBindingProposal; error?: string };
  if (!reply.ok) throw new Error(reply.blocked ? `map-model: agent declined — ${reply.notice}` : `map-model failed: ${reply.error ?? 'no proposal returned'}`);
  const proposal = reply.proposal!;
  const bindings: Binding[] = proposal.fieldBindings.filter((b) => b.status !== 'UNSUPPORTED' && b.bindsTo).map((b) => ({ column: b.bindsTo!, controlId: b.controlId }));

  // 2b. F6 — Widget Contract Learning. For each bound combobox, probe the live
  // widget with its record value to LEARN how its options render + commit, and
  // record the contract back onto `controls` — then REBUILD the UFM so the
  // compiler sees the learned contract (UfmControl is immutable once built).
  // PROBE=0 skips it.
  if (process.env['PROBE'] !== '0') {
    const byLocator = new Map(controls.map((c) => [c.locator, c]));
    const byId = new Map(ufm.controls.map((c) => [c.id, c]));
    const combos = bindings.filter((b) => {
      const spec = byId.get(b.controlId);
      return spec && ['aria-combobox', 'async-search-select', 'creatable-select'].includes(spec.widgetClass);
    });
    if (combos.length > 0) {
      console.log(`Probing ${combos.length} combobox widget(s) to learn interaction contracts (F6) ...`);
      // The probe locates controls via the monitor's proximity resolver (same as the
      // run-time), so inject the operator bundle and drive through its bridge.
      await page.evaluate(readFileSync(MONITOR_BUNDLE, 'utf8'));
      await page.evaluate('globalThis.__name = globalThis.__name || function (f) { return f; };');
    }
    const dom = monitorDomBridge(page);
    for (const b of combos) {
      const spec = byId.get(b.controlId)!;
      const c = byLocator.get(spec.locator);
      if (!c) continue;
      const value = String((record as Record<string, unknown>)[b.column] ?? '');
      const contract = await probeWidgetContract(page, dom, c.locator, value);
      if (contract) {
        c.widgetContract = contract;
        console.log(`   ✓ ${c.accessibleName}: ${contract.optionContainer}${contract.optionRow ? ' › ' + contract.optionRow : ''} (${contract.commit})`);
      } else {
        console.log(`   · ${c.accessibleName}: no contract learned (runtime will use heuristics)`);
      }
    }
    if (combos.length > 0) {
      ufm = buildUFM({ portalId: portalArg, formId: formArg, controls: toUfmInput(), baseLocators: controls.map((c) => c.locator), rules: ruleModel });
    }
  }

  // 3. G6 — the deterministic, fail-loud recipe compiler. successCheck is
  // deliberately omitted (a ratification-time decision) — no-submit-target/
  // no-success-check are therefore expected at draft stage and filtered out;
  // every other error code is a real compile failure.
  const readySelector = meta.heading ? `getByRole:heading[name="${meta.heading}"]` : 'h1';
  const submitLocator = meta.submitName ? `getByRole:button[name="${meta.submitName}"]` : 'getByRole:button[name="Submit"]';
  const compiled = compileRecipe(ufm, bindings, { readySelector, submitLocator });
  const stepErrors = compiled.errors.filter((e) => e.code !== 'no-submit-target' && e.code !== 'no-success-check');

  const draft = {
    portalId: portalArg,
    entryUrl: '',
    readySelector,
    steps: compiled.steps,
    submit: { locator: { primary: submitLocator, fallbacks: [] }, idempotent: false },
  };
  const parsed = draftRecipeSchema.safeParse(draft);
  if (!parsed.success) {
    console.error('\n⚠ Assembled draft failed schema validation:');
    for (const i of parsed.error.issues) console.error(`  - ${i.path.join('.') || '<root>'}: ${i.message}`);
  }

  printCompileReport(columns, proposal, compiled.report, stepErrors);

  // 4. Save draft + the structured model (provenance / re-mapping without re-capture).
  const modelPath = path.join(path.dirname(paths.fixture), `${formArg}.model.json`);
  mkdirSync(path.dirname(paths.draft), { recursive: true });
  mkdirSync(path.dirname(paths.fixture), { recursive: true });
  writeFileSync(paths.draft, JSON.stringify(draft, null, 2), 'utf8');
  writeFileSync(modelPath, JSON.stringify({ meta, controls, frameFields, ufm }, null, 2), 'utf8');
  console.log(`\nDraft saved → ${paths.draft}`);
  console.log(`Model saved → ${modelPath}`);
  console.log(
    stepErrors.length === 0 && parsed.success
      ? '\n✓ Compile PASSED — ready to dry-run.'
      : '\n✗ Compile FAILED — review the errors above before dry-run.',
  );
  process.exit(0);
}

function printCompileReport(columns: string[], proposal: AgentBindingProposal, report: CompileReport, errors: CompileError[]): void {
  console.log('\nCompile report');
  console.log('─'.repeat(72));
  console.log(`  CSV columns          : ${columns.length}`);
  console.log(`  Bound controls       : ${report.boundControls}`);
  console.log(`  Field steps          : ${report.fieldSteps}`);
  console.log(`  Activation steps     : ${report.activationSteps}`);
  console.log(`  Unresolved           : ${proposal.unresolved.length}`);
  console.log(`  Dropped dead nodes   : ${report.droppedDeadNodes.length}  (captured but never bound or used as a trigger)`);
  if (proposal.unresolved.length) {
    console.log('\n  Unresolved (no control bound for this column/control):');
    for (const u of proposal.unresolved) console.log(`    · ${u.column ?? u.controlId ?? '?'} — ${u.reason}`);
  }
  if (proposal.warnings.length) {
    console.log('\n  Agent warnings:');
    for (const w of proposal.warnings) console.log(`    · ${w}`);
  }
  if (errors.length) {
    console.log('\n  ⚠ COMPILE ERRORS (must never silently pass):');
    for (const e of errors) console.log(`    · [${e.code}] ${e.message}${e.column ? ` (column: ${e.column})` : ''}`);
  }
  if (report.ordering.length) {
    console.log('\n  Fill ordering constraints:');
    for (const o of report.ordering) console.log(`    · ${o.before} → ${o.after}  (${o.reason})`);
  }
  console.log('─'.repeat(72));
}

function pickFormTab(pages: Page[]): Page | undefined {
  return pages.find((p) => {
    const url = p.url();
    return url.startsWith('http') && !url.includes('accounts.google.com') && !url.includes('chrome://');
  });
}

async function postJson(url: string, body: unknown): Promise<unknown> {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${url} → ${r.status}: ${(await r.text()).slice(0, 400)}`);
  return r.json();
}

main().catch((error: unknown) => {
  console.error('\nlearn2 failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
