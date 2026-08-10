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
import { monitorDomBridge } from './trusted-input.js';
import { readCsv } from './csv.js';
import { extractRawControls, extractFormMeta, extractRepeatGroups } from './extract.js';
import { exploreForm } from './explore.js';
import { probeWidgetContract } from './probe-widget.js';
import { classifyAll, assignIds } from '../../shared/form-model.js';
import { assembleSteps, computeCoverage, assembleRepeatGroups, type MappingResult } from '../../shared/coverage.js';
import { portalPaths, resolveCsv } from './portal-paths.js';
import { draftRecipeSchema } from '../../shared/recipe.js';

const CDP_URL = 'http://localhost:9222';
const BACKEND = process.env['BACKEND'] ?? 'http://localhost:4000';
const MONITOR_BUNDLE = fileURLToPath(new URL('../../extension/dist/monitor.js', import.meta.url));

async function main(): Promise<void> {
  const [, , portalArg, formArg, csvArg] = process.argv;
  if (!portalArg || !formArg) throw new Error('Usage: npm run learn2 -- <portalId> <formId> [csvFile]');
  const paths = portalPaths(portalArg, formArg);
  const csvPath = resolveCsv(paths.dataDir, csvArg);
  const { schema, rows } = readCsv(csvPath);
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

  // 1b. Repeat groups (line-item tables) — detected structurally, matched
  // against this CSV's own repeated-column convention ("LineItem1_Qty",
  // "LineItem2_Qty", ...). Best-effort: a failure here degrades to "no
  // repeat groups", never fails the whole learn.
  let repeatGroups: ReturnType<typeof assembleRepeatGroups>['repeatGroups'] = [];
  try {
    const detected = await extractRepeatGroups(page);
    if (detected.length > 0) {
      const assembled = assembleRepeatGroups(detected, { recordColumns: columns });
      repeatGroups = assembled.repeatGroups;
      console.log(
        `Repeat groups: ${assembled.repeatGroups.length} assembled from ${detected.length} detected` +
          (assembled.skipped.length > 0 ? `, ${assembled.skipped.length} skipped (${assembled.skipped.map((s) => s.reason).join('; ')})` : '') +
          (assembled.pendingFields.length > 0 ? `, ${assembled.pendingFields.length} field(s) pending` : ''),
      );
    }
  } catch (error) {
    console.log(`Repeat-group detection skipped: ${error instanceof Error ? error.message : String(error)}`);
  }

  // 2. LLM binding (the ONLY AI step): column → controlId.
  console.log('Asking the backend to bind columns to controls (the model) ...');
  const reply = (await postJson(`${BACKEND}/map-model`, { controls, recordSchema: schema })) as { ok: boolean; mapping?: MappingResult; error?: string };
  if (!reply.ok || !reply.mapping) throw new Error(`map-model failed: ${reply.error ?? 'no mapping returned'}`);
  const mapping = reply.mapping;

  // 2b. F6 — Widget Contract Learning. For each bound combobox, probe the live
  // widget with its record value to LEARN how its options render + commit, and
  // record the contract on the control. Runtime then follows the contract instead
  // of guessing (no per-portal runtime patches). PROBE=0 skips it.
  if (process.env['PROBE'] !== '0') {
    const byId = new Map(controls.map((c) => [c.id, c]));
    const combos = mapping.mappings.filter((m) => byId.get(m.controlId)?.strategy.action === 'combobox');
    if (combos.length > 0) {
      console.log(`Probing ${combos.length} combobox widget(s) to learn interaction contracts (F6) ...`);
      // The probe locates controls via the monitor's proximity resolver (same as the
      // run-time), so inject the operator bundle and drive through its bridge.
      await page.evaluate(readFileSync(MONITOR_BUNDLE, 'utf8'));
      await page.evaluate('globalThis.__name = globalThis.__name || function (f) { return f; };');
    }
    const dom = monitorDomBridge(page);
    for (const m of combos) {
      const c = byId.get(m.controlId)!;
      const value = String((record as Record<string, unknown>)[m.column] ?? '');
      const contract = await probeWidgetContract(page, dom, c.locator, value);
      if (contract) {
        c.widgetContract = contract;
        console.log(`   ✓ ${c.accessibleName}: ${contract.optionContainer}${contract.optionRow ? ' › ' + contract.optionRow : ''} (${contract.commit})`);
      } else {
        console.log(`   · ${c.accessibleName}: no contract learned (runtime will use heuristics)`);
      }
    }
  }

  // 3. Deterministic assembly + coverage gate.
  const { steps, pending } = assembleSteps(mapping.mappings, controls);
  const coverage = computeCoverage(columns, controls, mapping, steps, pending);

  const draft = {
    portalId: portalArg,
    entryUrl: '',
    readySelector: meta.heading ? `getByRole:heading[name="${meta.heading}"]` : 'h1',
    steps,
    repeatGroups,
    submit: {
      locator: { primary: meta.submitName ? `getByRole:button[name="${meta.submitName}"]` : 'getByRole:button[name="Submit"]', fallbacks: [] },
      idempotent: false,
    },
  };
  const parsed = draftRecipeSchema.safeParse(draft);
  if (!parsed.success) {
    console.error('\n⚠ Assembled draft failed schema validation:');
    for (const i of parsed.error.issues) console.error(`  - ${i.path.join('.') || '<root>'}: ${i.message}`);
  }

  printCoverage(coverage);

  // 4. Save draft + the structured model (provenance / re-mapping without re-capture).
  const modelPath = path.join(path.dirname(paths.fixture), `${formArg}.model.json`);
  mkdirSync(path.dirname(paths.draft), { recursive: true });
  mkdirSync(path.dirname(paths.fixture), { recursive: true });
  writeFileSync(paths.draft, JSON.stringify(draft, null, 2), 'utf8');
  writeFileSync(modelPath, JSON.stringify({ meta, controls }, null, 2), 'utf8');
  console.log(`\nDraft saved → ${paths.draft}`);
  console.log(`Model saved → ${modelPath}`);
  console.log(coverage.passed ? '\n✓ Coverage gate PASSED — ready to dry-run.' : '\n✗ Coverage gate FAILED — review unmatched below before dry-run (P2 exploration will reveal conditional controls).');
  process.exit(0);
}

function printCoverage(c: ReturnType<typeof computeCoverage>): void {
  console.log('\nCoverage report');
  console.log('─'.repeat(72));
  console.log(`  CSV columns          : ${c.csvColumns}`);
  console.log(`  Reachable controls   : ${c.reachableControls}`);
  console.log(`  Mapped → steps       : ${c.mappedColumns}`);
  console.log(`  Pending (widget TBD) : ${c.pending.length}`);
  console.log(`  Unmatched            : ${c.unmatched.length}`);
  console.log(`  Coverage             : ${(c.coveragePct * 100).toFixed(1)}%  (threshold ${(c.threshold * 100).toFixed(0)}%)  → ${c.passed ? 'PASS' : 'FAIL'}`);
  if (c.pending.length) {
    console.log('\n  Pending (mapped to a control we cannot yet drive):');
    for (const p of c.pending) console.log(`    · ${p.column} → [${p.controlId}] ${p.widgetClass} (${p.reason})`);
  }
  if (c.unmatched.length) {
    console.log('\n  Unmatched (no control for this column in the captured state):');
    for (const u of c.unmatched) console.log(`    · ${u.column} — ${u.reason}`);
  }
  if (c.locatorIssues.length) {
    console.log('\n  ⚠ LOCATOR ISSUES (mapped but NOT reliably buildable — F2 gate):');
    for (const li of c.locatorIssues) console.log(`    · ${li.column} [${li.stepId}] — ${li.reason}: "${li.primary}"`);
  }
  if (c.unmappedControls.length) {
    console.log('\n  Controls with no column (informational):');
    console.log('    ' + c.unmappedControls.map((u) => `${u.name}[${u.widgetClass}]`).join(', '));
  }
  if (c.problems.length) {
    console.log('\n  ⚠ SILENT DROPS (must never happen):');
    for (const p of c.problems) console.log(`    · ${p}`);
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
