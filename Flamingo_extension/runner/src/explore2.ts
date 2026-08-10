// G3 live validation command — run the evidence-based single-hop structural explorer on a
// live form and PROVE it: full metrics, structural + behavioral impacts, revert-restoration
// checks, and concrete before/after coverage against the form's CSV. Report-only: never
// submits, reverts + verifies every probe, backs out of creation dialogs.
//
// Usage:  npm run explore2 -- <portalId> <formId> [csvFile] [budget]
//    (portal/form/csv optional — omit to just report edges without coverage)

import { chromium, type Page } from 'playwright-core';
import { exploreStructural, coverage } from './structural-explorer.js';
import { inferRules, isTentative } from '../../shared/rule-inference.js';
import { readCsv } from './csv.js';
import { portalPaths, resolveCsv } from './portal-paths.js';

const CDP_URL = process.env['CDP_URL'] ?? 'http://localhost:9222';

const short = (loc: string): string => loc.replace(/^getByLabel:/, '').replace(/\[class\*="popover-container-([^"]+)"\].*/, '$1').slice(0, 34);

function pickFormTab(pages: Page[]): Page | undefined {
  return pages.find((p) => {
    const url = p.url();
    return url.startsWith('http') && !url.includes('accounts.google.com') && !url.includes('chrome://');
  });
}

async function main(): Promise<void> {
  const [, , portalArg, formArg, csvArg, budgetArg] = process.argv;
  const budget = Number(budgetArg ?? '40');

  let columns: string[] | null = null;
  if (portalArg && formArg) {
    try {
      const paths = portalPaths(portalArg, formArg);
      columns = readCsv(resolveCsv(paths.dataDir, csvArg)).schema.map((f) => f.field);
    } catch {
      columns = null;
    }
  }

  const browser = await chromium.connectOverCDP(CDP_URL);
  const page = pickFormTab(browser.contexts()[0]?.pages() ?? []);
  if (!page) throw new Error('No portal tab found. Open the form (logged in) in the CDP Chrome.');
  console.log(`Form tab: ${page.url().slice(0, 80)}\n`);

  const t = await exploreStructural(page, { budget });
  const m = t.metrics;

  console.log('METRICS');
  console.log('─'.repeat(58));
  console.log(`  interactions attempted   : ${m.attempted}`);
  console.log(`  structural changes       : ${m.structuralChanges}`);
  console.log(`  behavioral changes       : ${m.behavioralChanges}`);
  console.log(`  dependency edges learned : ${m.edges}`);
  console.log(`  base controls            : ${m.baseControls}`);
  console.log(`  newly discovered controls: ${m.newControls}`);
  console.log(`  merged control set       : ${m.mergedControls}`);
  console.log(`  probes reverted (proven) : ${m.reverted}/${m.attempted}`);
  console.log(`  irreversible branches    : ${m.irreversible}`);
  console.log(`  form drifted from base   : ${m.driftFromBaseAtEnd ? 'YES (see irreversible)' : 'no — restored'}`);
  console.log('─'.repeat(58));

  if (columns) {
    const before = coverage(columns, t.base.map((c) => c.name));
    const after = coverage(columns, t.merged.map((c) => c.name));
    console.log('\nCOVERAGE (approximate name-match vs the CSV — a metric, not the LLM binding)');
    console.log(`  before (base capture)  : ${before.matched}/${before.total}  (${(before.pct * 100).toFixed(1)}%)`);
    console.log(`  after  (base + reveals): ${after.matched}/${after.total}  (${(after.pct * 100).toFixed(1)}%)`);
    console.log(`  improvement            : +${after.matched - before.matched} columns  (+${((after.pct - before.pct) * 100).toFixed(1)} pts)`);
  }

  if (t.edges.length > 0) {
    console.log('\nDEPENDENCY EDGES (impact-ranked):');
    for (const e of [...t.edges].sort((a, b) => b.impact.score - a.impact.score)) {
      const i = e.interaction;
      const what = i.kind === 'select-option' ? `${i.label} = "${i.value}"` : `${i.label} (toggle)`;
      console.log(`  [score ${String(e.impact.score).padStart(3)}] ${what}   +${e.delta.added.length} added ~${e.delta.changed.length} changed -${e.delta.removed.length} removed  behavioral ${e.impact.behavioral}`);
      for (const loc of e.revealed.slice(0, 6)) console.log(`        · reveals ${loc}`);
    }
  }

  if (t.irreversible.length > 0) {
    console.log('\n⚠ IRREVERSIBLE BRANCHES (probe could not restore the pre-probe structural state):');
    for (const r of t.irreversible) console.log(`  · ${r.label} — ${r.reason}`);
  }

  // G4 — derive the business-rule IR from the exploration trace (deterministic, no LLM).
  const model = inferRules({ edges: t.edges }, `${portalArg ?? 'form'}/${formArg ?? ''}`);
  console.log(`\nINFERRED RULE MODEL (schema ${model.schemaVersion}, trace ${model.trace}) — ${model.rules.length} rules:`);
  const byType = (ty: string): typeof model.rules => model.rules.filter((r) => r.type === ty);
  for (const ty of ['structural', 'behavioral', 'ordering', 'validation'] as const) {
    const rs = byType(ty);
    if (rs.length === 0) continue;
    console.log(`  ${ty} (${rs.length}):`);
    for (const r of rs) {
      const pv = Array.isArray(r.predicate.value) ? `∈{${r.predicate.value.join(',')}}` : r.predicate.value !== undefined ? `=="${r.predicate.value}"` : `(${r.predicate.op})`;
      const conf = `${(r.confidence * 100).toFixed(0)}%${isTentative(r) ? ' tentative' : ''}`;
      console.log(`    [${r.id}] IF ${short(r.predicate.control)} ${pv} THEN ${r.effect.kind}(${short(r.effect.target)}${r.effect.source ? ` ⟵ ${short(r.effect.source)}` : ''})  {sup ${r.support}, ${conf}}`);
    }
  }

  console.log('\n(nothing was submitted)');
  process.exit(0);
}

main().catch((error: unknown) => {
  console.error('\nexplore2 failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
