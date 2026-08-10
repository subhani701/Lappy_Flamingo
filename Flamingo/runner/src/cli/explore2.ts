// G3 live validation command — run the evidence-based single-hop structural explorer on a
// live form and PROVE it: full metrics, structural + behavioral impacts, revert-restoration
// checks, and concrete before/after coverage against the form's CSV. Report-only: never
// submits, reverts + verifies every probe, backs out of creation dialogs.
//
// Usage:  npm run explore2 -- <portalId> <formId> [csvFile] [budget]
//    (portal/form/csv optional — omit to just report edges without coverage)

import { chromium, type Page } from 'playwright-core';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exploreStructural, coverage } from '../exploration/structural-explorer.js';
import { inferRules, isTentative } from '../../../shared/exploration/rule-inference.js';
import { buildUFM, type UfmControlInput } from '../../../shared/model/unified-form-model.js';
import { compileRecipe, type Binding } from '../../../shared/recipe/compiler.js';
import { learnFormWidgets, CONTRACT_REQUIRED, probeValueFor } from '../exploration/widget-learning.js';
import { monitorDomBridge } from '../capture/trusted-input.js';
import { readCsvOrXlsx } from '../lib/csv.js';
import { portalPaths, resolveCsv } from '../lib/portal-paths.js';
import { writeCapture, writeWidgetGraph, writeStateGraph, writeDependencyGraph, writeUFM, writeBindings, writeManifest, buildManifest, printManifest } from '../lib/artifacts.js';
import { bindViaBackend, mappingToBindings, synthViaBackend, type SynthValue } from '../lib/bind.js';
import { draftRecipeSchema, type RecordField } from '../../../shared/recipe/recipe.js';
import type { MappingResult } from '../../../shared/exploration/coverage.js';

const CDP_URL = process.env['CDP_URL'] ?? 'http://localhost:9222';
const BACKEND = process.env['BACKEND'] ?? 'http://localhost:4100';
const MONITOR_BUNDLE = fileURLToPath(new URL('../../../extension/dist/monitor.js', import.meta.url));

const short = (loc: string): string => loc.replace(/^getByLabel:/, '').replace(/\[class\*="popover-container-([^"]+)"\].*/, '$1').slice(0, 34);

// Name-match a control to the CSV column whose value should make its options appear. Token
// overlap — the SAME approximate matcher `coverage` uses. Returns the row value, or undefined.
const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function matchedRowValue(controlName: string, columns: string[], row: Record<string, string>): string | undefined {
  const cn = norm(controlName);
  const toks = cn.split(' ').filter((t) => t.length > 2);
  const hit = columns.find((col) => {
    const c = norm(col);
    if (!c) return false;
    if (c.includes(cn) || cn.includes(c)) return true;
    const strong = toks.filter((t) => c.includes(t)).length;
    return toks.length > 0 && strong >= Math.ceil(toks.length / 2);
  });
  return hit ? row[hit] : undefined;
}

// Serialize the synthetic one-row record to CSV (RFC-4180 quoting) so `dryrun`/`ratify` can consume
// it exactly like a hand-authored record file.
function toCsv(schema: RecordField[], row: Record<string, string>): string {
  const esc = (s: string): string => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const header = schema.map((f) => esc(f.field)).join(',');
  const line = schema.map((f) => esc(row[f.field] ?? '')).join(',');
  return `${header}\n${line}\n`;
}

function pickFormTab(pages: Page[]): Page | undefined {
  return pages.find((p) => {
    const url = p.url();
    return url.startsWith('http') && !url.includes('accounts.google.com') && !url.includes('chrome://');
  });
}

async function main(): Promise<void> {
  // Usage:  explore2 -- <portalId> <formId> [csvFile] [budget] [depth]
  // The CSV is OPTIONAL. If the 3rd positional is a bare number it's read as the budget (no CSV) so
  // the no-CSV form `explore2 -- portal form 40 2` works — the AI then synthesizes test values.
  const [, , portalArg, formArg, a3, a4, a5] = process.argv;
  const csvOmitted = a3 !== undefined && /^\d+$/.test(a3);
  const csvArg = csvOmitted ? undefined : a3;
  const budget = Number((csvOmitted ? a3 : a4) ?? '40');
  const depth = Number((csvOmitted ? a4 : a5) ?? '1'); // pass 2 for G7 multi-hop
  // NO-CSV mode is EXPLICIT: either a bare-number 3rd arg (CSV positional skipped) or CSV=none. It
  // is NOT triggered by merely omitting every trailing arg — that would silently ignore a data
  // bundle. When set, we never auto-pick a CSV; the AI synthesizes test values instead.
  const noCsv = csvOmitted || process.env['CSV'] === 'none';

  let columns: string[] | null = null;
  let csvSchema: RecordField[] | null = null; // the record schema (RecordField[]) for LLM binding
  let firstRow: Record<string, string> = {};
  let deltaPath: string | null = null; // where the previous run's widget summary is persisted
  if (portalArg && formArg) {
    const paths = portalPaths(portalArg, formArg);
    deltaPath = `${paths.portalDir}/.widget-learning-${formArg}.json`;
    if (noCsv) {
      console.log('NO-CSV mode — the backend AI will synthesize test values (nothing auto-loaded from data/).');
    } else try {
      const csv = readCsvOrXlsx(resolveCsv(paths.dataDir, csvArg));
      columns = csv.schema.map((f) => f.field);
      csvSchema = csv.schema;
      firstRow = csv.rows[0] ?? {};
    } catch {
      columns = null;
    }
  }

  const browser = await chromium.connectOverCDP(CDP_URL);
  const page = pickFormTab(browser.contexts()[0]?.pages() ?? []);
  if (!page) throw new Error('No portal tab found. Open the form (logged in) in the CDP Chrome.');
  console.log(`Form tab: ${page.url().slice(0, 80)}\n`);

  const t = await exploreStructural(page, { budget, depth });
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
      const what = e.depth === 2 && e.path ? `${e.path[0]!.label}${e.path[0]!.value ? `="${e.path[0]!.value}"` : ''} → ${i.label}${i.value ? `="${i.value}"` : ''}` : i.kind === 'select-option' ? `${i.label} = "${i.value}"` : `${i.label} (toggle)`;
      const tag = e.depth === 2 ? '2-hop ' : '';
      console.log(`  [score ${String(e.impact.score).padStart(3)}] ${tag}${what}   +${e.delta.added.length} added ~${e.delta.changed.length} changed -${e.delta.removed.length} removed  behavioral ${e.impact.behavioral}`);
      for (const loc of e.revealed.slice(0, 6)) console.log(`        · reveals ${loc}`);
    }
    if (t.metrics.multiHopEdges) console.log(`  (${t.metrics.multiHopEdges} of the above are 2-hop / G7 edges — discovered inside a revealed state)`);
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

  // G5 — fold the union control set + rules into the versioned Unified Form Model (the IR the
  // Recipe Compiler will lower). Pure/deterministic — no LLM. The runtime never sees this.
  const ufmControls: UfmControlInput[] = t.merged.map((c) => ({ locator: c.locator, accessibleName: c.name, widgetClass: c.widgetClass, required: c.required, options: c.options }));
  const ufm = buildUFM({
    portalId: portalArg ?? 'form',
    formId: formArg ?? '',
    controls: ufmControls,
    baseLocators: t.base.map((c) => c.locator),
    rules: model,
  });
  const always = ufm.controls.filter((c) => c.presence.kind === 'always').length;
  const conditional = ufm.controls.filter((c) => c.presence.kind === 'conditional');
  const withDep = ufm.controls.filter((c) => c.behavior.optionsDependOn?.length).length;
  const ordered = ufm.controls.filter((c) => c.constrainedBy.length).length;
  console.log(`\nUNIFIED FORM MODEL (schema ${ufm.schemaVersion}) — ${ufm.controls.length} controls, ${ufm.rules.length} rules:`);
  console.log(`  always-present     : ${always}`);
  console.log(`  conditional        : ${conditional.length}  (presence gated by reveal-rules)`);
  console.log(`  options depend-on  : ${withDep}  (constrainOptions)`);
  console.log(`  fill-order bound   : ${ordered}  (orderBefore)`);
  for (const c of conditional) {
    const preds = c.presence.kind === 'conditional' ? c.presence.activatedBy.map((r) => `${short(r.predicate.control)} ${Array.isArray(r.predicate.value) ? `∈{${r.predicate.value.join(',')}}` : r.predicate.value !== undefined ? `=="${r.predicate.value}"` : r.predicate.op}`) : [];
    console.log(`    · ${short(c.locator)}  ⇐  ${preds.length ? preds.join(' | ') : '⚠ activation UNKNOWN (no reveal-rule — compiler will flag if bound)'}`);
  }

  // The minimal control shape the backend AI endpoints read — shared by value-synthesis (below)
  // and LLM binding (later). Built once from the merged UFM.
  const bindControls = ufm.controls.map((c) => ({ id: c.id, accessibleName: c.accessibleName, widgetClass: c.widgetClass, options: c.options }));

  // NO-CSV PATH — the design-time run may happen before any real data exists (a brand-new portal).
  // Rather than capture a hollow, unfillable structure, ask the backend AI to propose ONE realistic
  // test value per control (options snapped to a real option). This yields a synthetic one-row
  // record keyed by accessibleName, so: (a) widget learning probes with realistic values, and
  // (b) the form becomes dry-runnable. The human swaps in real data before any live run. SYNTH=off
  // opts out (structure-only). Fail-loud: if the backend is down we capture structure only, never
  // invent data silently.
  let synthesized = false;
  let synthList: SynthValue[] = [];
  if (!columns && process.env['SYNTH'] !== 'off') {
    try {
      synthList = await synthViaBackend(BACKEND, bindControls);
      const byId = new Map(synthList.map((v) => [v.controlId, v]));
      csvSchema = ufm.controls.map((c) => ({ field: c.accessibleName, type: 'string', sample: byId.get(c.id)?.value }));
      columns = csvSchema.map((f) => f.field);
      firstRow = Object.fromEntries(ufm.controls.map((c) => [c.accessibleName, byId.get(c.id)?.value ?? '']));
      synthesized = true;
      const valued = synthList.filter((v) => v.value !== '').length;
      console.log(`\nAI VALUE SYNTHESIS (no CSV — the backend AI proposed test values): ${valued}/${ufm.controls.length} controls valued`);
      for (const c of ufm.controls) {
        const v = byId.get(c.id)?.value ?? '';
        console.log(`     ${short(c.locator).padEnd(28)} = ${v === '' ? '(none)' : `"${v}"`}`);
      }
    } catch (e) {
      console.log(`\n⚠ AI value synthesis unavailable (${e instanceof Error ? e.message : e}) — capturing STRUCTURE only (no fill values). Start the backend on :4100 for AI values.`);
    }
  }

  // P1 — WIDGET LEARNING (F6). Drive every server-backed widget to learn its complete contract
  // so the compiler no longer rejects comboboxes for "no contract". The monitor bundle is
  // (re)injected (idempotent IIFE) and the same guarded live probe the run-time trusts is used:
  // types a probe value / opens a calendar, observes, RESTORES — never selects, never submits.
  const widgetControls = ufm.controls.filter((c) => CONTRACT_REQUIRED.has(c.widgetClass));
  if (widgetControls.length > 0) {
    await page.evaluate(readFileSync(MONITOR_BUNDLE, 'utf8'));
    await page.evaluate('globalThis.__name = globalThis.__name || function (f) { return f; };');
    const dom = monitorDomBridge(page);
    console.log(`\nWIDGET LEARNING (F6, activation-aware) — ${widgetControls.length} server-backed widget(s); each probed INSIDE its conditional state (set trigger → probe → revert):`);
    // The explorer proved some interactions irreversible (e.g. Incoterms EXW/FCA). Extract the
    // trigger control NAMES so the learner runs those activation groups LAST (their un-revertable
    // drift can't corrupt other groups' base state). Label shape: `Incoterms="EXW"` → "Incoterms".
    const irreversibleTriggers = new Set(t.irreversible.map((r) => r.label.split(/[=(]/)[0]!.trim()).filter(Boolean));
    const learned = await learnFormWidgets(page, dom, ufm, {
      valueFor: (c) => probeValueFor(c.accessibleName, columns ? matchedRowValue(c.accessibleName, columns, firstRow) : undefined),
      log: (m) => console.log(m),
      irreversibleTriggers,
    });
    const byLoc = new Map(learned.map((r) => [r.locator, r]));
    // Attach each learned contract onto its UFM control (mutating the IR in place).
    for (const c of ufm.controls) {
      const r = byLoc.get(c.locator);
      if (r?.contract) {
        c.widgetContract = r.contract;
        c.verify = c.verify ?? r.contract.verify;
      }
    }
    const ok = learned.filter((r) => r.contract);
    const rejectedR = learned.filter((r) => !r.contract);
    const learnedNames = ok.map((r) => r.name).sort();
    const rejectedNames = rejectedR.map((r) => r.name).sort();

    // §1 WIDGET LEARNING SUMMARY (+ delta vs the previous run of this exact form).
    interface WidgetRunSummary { total: number; learned: string[]; rejected: string[] }
    let prev: WidgetRunSummary | null = null;
    if (deltaPath) {
      try { prev = JSON.parse(readFileSync(deltaPath, 'utf8')) as WidgetRunSummary; } catch { prev = null; }
    }
    console.log(`\n═══ WIDGET LEARNING SUMMARY ═══`);
    console.log(`  total learnable widgets : ${learned.length}`);
    console.log(`  successfully learned    : ${ok.length}`);
    console.log(`  rejected                : ${rejectedR.length}`);
    if (prev) {
      const nowLearned = new Set(learnedNames);
      const prevLearned = new Set(prev.learned);
      const gained = [...nowLearned].filter((n) => !prevLearned.has(n)).sort();
      const lost = [...prevLearned].filter((n) => !nowLearned.has(n)).sort();
      console.log(`  Δ vs previous run       : learned ${prev.learned.length} → ${ok.length} (${ok.length - prev.learned.length >= 0 ? '+' : ''}${ok.length - prev.learned.length}), rejected ${prev.rejected.length} → ${rejectedR.length} (${rejectedR.length - prev.rejected.length >= 0 ? '+' : ''}${rejectedR.length - prev.rejected.length})`);
      console.log(`  newly learned           : ${gained.length ? gained.join(', ') : 'none'}`);
      console.log(`  newly rejected (regress): ${lost.length ? lost.join(', ') : 'none'}`);
    } else {
      console.log(`  Δ vs previous run       : (no prior run recorded for this form — this run becomes the baseline)`);
    }
    if (deltaPath) {
      try { writeFileSync(deltaPath, JSON.stringify({ total: learned.length, learned: learnedNames, rejected: rejectedNames }, null, 2)); } catch { /* best-effort */ }
    }

    console.log(`\n  PER-WIDGET RESULT:`);
    for (const r of learned) {
      const pre = r.prerequisites?.length ? ` prereq={${r.prerequisites.join(', ')}}` : '';
      if (r.contract) console.log(`     ✓ ${short(r.locator).padEnd(28)} [${r.activation}]${pre} ${r.strategy}→ open=${r.contract.open} container=${r.contract.optionContainer}${r.contract.optionRow ? ` row=${r.contract.optionRow}` : ''} commit=${r.contract.commit}`);
      else console.log(`     ✗ ${short(r.locator).padEnd(28)} [${r.activation}]${pre} — ${r.reason}`);
    }
    // P3 §7 — full per-widget diagnostics for every rejection (no generic "could not learn").
    const rejected = learned.filter((r) => !r.contract);
    if (rejected.length > 0) {
      console.log(`\n  REJECTED WIDGET DIAGNOSTICS (${rejected.length}):`);
      for (const r of rejected) {
        const e = r.evidence;
        console.log(`   • ${r.name}  (${r.widgetClass})`);
        // Raw DOM classification signals (Priority 2 — no inference).
        console.log(`       DOM: tag=${e?.tag ?? '?'} type=${e?.inputType ?? '-'} role=${e?.role ?? '-'} aria-haspopup=${e?.ariaHasPopup ?? '-'} aria-expanded=${e?.ariaExpanded ?? '-'} aria-controls=${e?.ariaControls ?? '-'} aria-autocomplete=${e?.ariaAutocomplete ?? '-'}`);
        console.log(`       placeholder=${e?.placeholder ? `"${e.placeholder}"` : '-'}  containerClass=${e?.containerClass ?? '-'}`);
        console.log(`       locator              : ${r.locator}`);
        console.log(`       activation path      : ${r.activation}`);
        console.log(`       prerequisite chain   : ${e?.prerequisiteChain.length ? e.prerequisiteChain.join(' → ') : 'none'}`);
        console.log(`       prerequisites helped : ${r.prerequisites?.join(', ') || 'none'}`);
        console.log(`       strategies tried     : ${r.strategiesTried?.join(', ') || 'none'}`);
        console.log(`       guard / hint seen    : ${r.guardsSeen?.length ? r.guardsSeen.map((g) => `"${g}"`).join(' | ') : 'none'}`);
        console.log(`       popup observed       : rows=${e?.optionRows ?? 0}${e?.optionRows ? ` role=${e.popupRole ?? '-'} classes=[${e.popupClasses}] ${e.popupWidth}×${e.popupHeight} (${e.popupAreaPct}% vp)` : ' (no popup appeared)'}`);
        // Probe-path observable state (Rule 6) — WHY the popup did/didn't render.
        console.log(`       after interaction    : clickPoint=${e?.clickPointFound === undefined ? '?' : e.clickPointFound} value="${e?.valueAfterType ?? ''}" aria-expanded=${e?.ariaExpandedAfter || '-'} ownedPopupRendered=${e?.ownedPopupRendered === undefined ? 'n/a' : e.ownedPopupRendered}`);
        const verdict = r.guardsSeen?.length ? 'LEARNER (unmet prerequisite still hinted)' : (r.rowsDetected ?? 0) > 0 ? 'LEARNER (rows appeared, deriveContract rejected the container)' : 'CAPTURE-or-PORTAL (no popup for any value/strategy — inspect DOM signals above)';
        console.log(`       likely category      : ${verdict}`);
        console.log(`       final reason         : ${r.reason}`);
      }
    }
  }

  // BINDING (RPA-Design.docx §4.1 step 3 / §9.3) — the ONE LLM step. Bind the record's CSV
  // columns to the UFM controls via the BACKEND map-model (key stays server-side). Falls back to a
  // clearly-LABELLED structural self-bind only if the backend is unreachable OR no CSV was given —
  // never silently; the chosen mode is printed and recorded in bindings.json.
  let bindMode: 'llm' | 'self-bind' | 'synth' = 'self-bind';
  let mapping: MappingResult | undefined;
  let bindings: Binding[];
  if (synthesized) {
    // The synthetic record is keyed by accessibleName, so binding is a trivial identity (each
    // control fills its own AI-proposed value). No map-model call — there is nothing to bind ACROSS.
    bindings = ufm.controls.map((c) => ({ column: c.accessibleName, controlId: c.id }));
    bindMode = 'synth';
    console.log(`\nBINDING: identity bind over AI-synthesized values (${bindings.length} controls) — no CSV given, values from the AI.`);
  } else if (columns && process.env['BIND'] !== 'self') {
    try {
      mapping = await bindViaBackend(BACKEND, bindControls, csvSchema!);
      bindings = mappingToBindings(mapping);
      bindMode = 'llm';
      console.log(`\nLLM BINDING (backend map-model): ${mapping.mappings.length} bound, ${mapping.unmatched.length} unmatched of ${csvSchema!.length} columns`);
    } catch (e) {
      bindings = ufm.controls.map((c) => ({ column: c.accessibleName, controlId: c.id }));
      console.log(`\n⚠ LLM binding unavailable (${e instanceof Error ? e.message : e}) — falling back to STRUCTURAL self-bind (labelled, not real bindings). Start the backend + pass a CSV for real binding.`);
    }
  } else {
    bindings = ufm.controls.map((c) => ({ column: c.accessibleName, controlId: c.id }));
    console.log(`\nBINDING: structural self-bind (${!columns ? 'no CSV given' : 'BIND=self'}) — set up backend + CSV for real LLM binding.`);
  }
  const compiled = compileRecipe(ufm, bindings, {});
  const isEnvErr = (c: string): boolean => c === 'no-submit-target' || c === 'no-success-check';
  const compileErrs = compiled.errors.filter((e) => !isEnvErr(e.code));
  const errsOf = (code: string): typeof compiled.errors => compiled.errors.filter((e) => e.code === code);

  console.log(`\nRECIPE COMPILE (${bindMode === 'llm' ? 'REAL LLM bindings from backend map-model' : bindMode === 'synth' ? 'AI-synthesized test values — no CSV (swap in real data before live)' : 'structural self-bind — labelled, not real bindings'}):`);
  console.log(`  field steps        : ${compiled.report.fieldSteps}`);
  console.log(`  activation steps   : ${compiled.report.activationSteps}`);
  console.log(`  ordering edges     : ${compiled.report.ordering.length}`);
  console.log(`  dead nodes dropped : ${compiled.report.droppedDeadNodes.length}`);
  console.log(`  compile errors     : ${compileErrs.length}  (fail-loud — the compiler REJECTED these, no silent repair)`);

  if (compiled.report.activationSteps > 0) {
    console.log('\n  ACTIVATION STEPS (press-to-reveal, idempotent:false):');
    for (const s of compiled.steps.filter((s) => s.action === 'click' && !s.bindsTo)) console.log(`     ⟳ ${short(s.locator.primary)}`);
  }
  console.log('\n  COMPILED STEP PLAN (topologically ordered):');
  for (const s of compiled.steps) {
    const n = String(compiled.steps.indexOf(s) + 1).padStart(2);
    const tag = s.action === 'click' && !s.bindsTo ? '⟳ activate' : s.action;
    console.log(`     ${n}. ${tag.padEnd(14)} ${short(s.locator.primary)}${s.required === false ? '  (conditional/optional)' : ''}`);
  }
  if (compiled.report.ordering.length > 0) {
    console.log('\n  ORDERING CONSTRAINTS (each traced to its rule):');
    for (const o of compiled.report.ordering) console.log(`     ${short(o.before)}  →  ${short(o.after)}   [${o.reason}]`);
  }

  // Requirement #6 — categorized rejections. Every place the compiler refused to compile.
  const unreachable = errsOf('missing-activation-path');
  const noContract = errsOf('incomplete-widget-contract');
  const unsupported = errsOf('unsupported-widget');
  const unknownTarget = errsOf('unknown-binding-target');
  const cycles = errsOf('dependency-cycle');
  const unknownActivation = ufm.controls.filter((c) => c.presence.kind === 'conditional' && c.presence.activatedBy.length === 0);
  if (compileErrs.length > 0) {
    console.log('\n  ⛔ REJECTIONS (compiler refused — these would be unsafe to run):');
    const dump = (label: string, es: typeof compiled.errors): void => {
      if (es.length) console.log(`     ${label} (${es.length}):`), es.forEach((e) => console.log(`        · ${short(e.controlId ?? '')} — ${e.message}${e.evidence ? `  (${e.evidence})` : ''}`));
    };
    dump('unreachable (missing activation path)', unreachable);
    dump('lacking widget contract', noContract);
    dump('unsupported widget class', unsupported);
    dump('unknown binding target', unknownTarget);
    dump('dependency cycle', cycles);
  }

  // Requirement #5 — STAGE CONSERVATION: prove no control identity is lost Explorer → UFM →
  // compiled recipe (accounting for every drop with a reason). Pure set arithmetic on locators.
  const exploredIds = new Set(t.merged.map((c) => c.locator));
  const ufmIds = new Set(ufm.controls.map((c) => c.id));
  const compiledFieldIds = new Set(compiled.steps.filter((s) => s.bindsTo).map((s) => s.locator.primary));
  const rejectedIds = new Set(compileErrs.map((e) => e.controlId).filter(Boolean) as string[]);
  const lostExplorerToUfm = [...exploredIds].filter((id) => !ufmIds.has(id));
  const missingInCompile = [...ufmIds].filter((id) => !compiledFieldIds.has(id) && !rejectedIds.has(id) && !compiled.report.droppedDeadNodes.includes(id));
  console.log('\nSTAGE CONSERVATION (no information lost, or every drop explained):');
  console.log(`  Explorer merged controls : ${exploredIds.size}`);
  console.log(`  UFM controls             : ${ufmIds.size}   ${exploredIds.size === ufmIds.size ? '✓ 1:1 with explorer' : `⚠ delta ${exploredIds.size - ufmIds.size}`}`);
  console.log(`    lost explorer→UFM      : ${lostExplorerToUfm.length ? lostExplorerToUfm.map(short).join(', ') : 'none ✓'}`);
  console.log(`  Compiled field steps     : ${compiledFieldIds.size}`);
  console.log(`  UFM controls accounted   : field ${compiledFieldIds.size} + rejected ${rejectedIds.size} + dead ${compiled.report.droppedDeadNodes.length} = ${compiledFieldIds.size + rejectedIds.size + compiled.report.droppedDeadNodes.length} / ${ufmIds.size}`);
  console.log(`    unexplained drops      : ${missingInCompile.length ? missingInCompile.map(short).join(', ') : 'none ✓ (every UFM control is a field, a rejection, or a reasoned dead-node)'}`);

  // Requirement #7 — the runtime-readiness verdict, computed from the compile result.
  const runnableSteps = compiled.ok || compiled.errors.every((e) => isEnvErr(e.code));
  console.log('\nRUNTIME READINESS — "Can the runtime execute this compiled recipe today without exploration artifacts?"');
  if (runnableSteps && compileErrs.length === 0) {
    console.log('  step plan: YES — the compiled steps are self-contained (locators + actions + verify + activation).');
    console.log('  full recipe: needs submit locator + successCheck (supplied at ratification, §5.2) — NOT an exploration artifact.');
    console.log('  → The runtime consumes ONLY the compiled recipe; the UFM/rules/trace never reach it.');
  } else {
    console.log('  NO — the compiler REJECTED one or more controls; a runnable recipe cannot be emitted until they are resolved:');
    if (unreachable.length) console.log(`     · ${unreachable.length} control(s) have no activation path (need a reveal-rule or a bound trigger).`);
    if (noContract.length) console.log(`     · ${noContract.length} combobox(es) lack a widget contract (run the F6 probe to learn it).`);
    if (unsupported.length) console.log(`     · ${unsupported.length} control(s) use an unsupported widget class.`);
    if (unknownActivation.length) console.log(`     · ${unknownActivation.length} conditional control(s) have UNKNOWN activation (multi-hop / G7 territory).`);
    console.log('  This is the correct fail-loud behaviour: the runtime is never handed a recipe that guesses.');
  }

  // PERSIST the canonical design-time artifacts to the directive §18 tree (captures/ graphs/ ufm/
  // bindings/) with content hashes, then print the §22 manifest checklist. Snapshot = immutable
  // evidence; the three graphs are first-class (widget = classified controls, state = explorer
  // edges, dependency = inferred rule model); UFM = the merged IR. Real LLM bindings + dry-run +
  // ratified recipe are produced by the learn2 / dryrun / ratify commands (later stages).
  if (portalArg && formArg) {
    const pid = portalArg, fid = formArg;
    const capturedAt = new Date().toISOString();
    const snapshot = { capturedAt, base: t.base, merged: t.merged, metrics: t.metrics };
    const snap = writeCapture(pid, fid, snapshot);
    const widget = writeWidgetGraph(pid, fid, { nodes: t.merged.map((c) => ({ locator: c.locator, name: c.name, widgetClass: c.widgetClass, required: c.required, enabled: c.enabled })) });
    const state = writeStateGraph(pid, fid, { edges: t.edges, irreversible: t.irreversible });
    const dependency = writeDependencyGraph(pid, fid, model);
    const ufmRef = writeUFM(pid, fid, ufm);
    const bindSource = bindMode === 'llm' ? 'backend map-model (LLM)' : bindMode === 'synth' ? 'AI value synthesis (no CSV — test values, swap in real data before live)' : 'structural self-bind (labelled — not real bindings)';
    const bindRef = writeBindings(pid, fid, { mode: bindMode, source: bindSource, bindings, ...(mapping ? { unmatched: mapping.unmatched } : {}), ...(synthesized ? { synthValues: synthList } : {}) });
    const manifest = buildManifest(pid, fid, capturedAt, { snapshot: snap, widgetGraph: widget, stateGraph: state, dependencyGraph: dependency, ufm: ufmRef, bindings: bindRef });
    writeManifest(pid, fid, manifest);
    printManifest(manifest, (s) => console.log(s));
    // NO-CSV path: persist the AI-synthesized record as a real CSV so the operator can immediately
    // dry-run it (then edit it to real data before any live run).
    if (synthesized && csvSchema) {
      const dataDir = portalPaths(pid, fid).dataDir;
      const synthCsv = `${dataDir}/${fid}.synth.csv`;
      try {
        mkdirSync(dataDir, { recursive: true });
        writeFileSync(synthCsv, toCsv(csvSchema, firstRow));
        console.log(`\n  SYNTHETIC RECORD (AI test values) written → ${synthCsv}`);
        console.log(`     dry-run it:  npm run dryrun -- ${pid} ${fid} ${fid}.synth.csv`);
        console.log(`     ⚠ these are AI-invented TEST values — edit this CSV to real data before any live run.`);
      } catch (e) {
        console.log(`\n  ⚠ could not write synthetic record CSV: ${e instanceof Error ? e.message : e}`);
      }
    } else if (bindMode === 'self-bind') {
      console.log('  (bindings here are the STRUCTURAL self-bind; run learn2 for the real backend-LLM bindings, then dryrun → ratify)');
    }

    // DRAFT RECIPE — wrap the compiler's validated steps as the DraftRecipe that `dryrun`/`ratify`
    // consume (they read paths.draft). Without this the compiled plan is printed but unreachable to
    // the next stage. Written for ANY bind mode with ≥1 step (partial drafts are dry-runnable — the
    // monitor never halts in dry-run). readySelector = a proven always-present control (reliable
    // "form loaded" signal); submit is best-effort from the live page and is re-confirmed by a human
    // at ratify (nothing is ever auto-submitted). The draft is schema-validated before writing —
    // fail-loud, never emit a broken draft.
    if (compiled.steps.length === 0) {
      console.log(`\n  ⚠ NO DRAFT WRITTEN — 0 compilable steps (${compileErrs.length} rejection(s)). Resolve the rejections above, then re-run.`);
    } else {
      const alwaysCtrl = ufm.controls.find((c) => c.presence.kind === 'always') ?? ufm.controls[0];
      const readySelector = alwaysCtrl?.locator ?? 'h1';
      let submitName = 'Submit';
      try {
        submitName = (await page.evaluate(() => {
          const btns = Array.from(document.querySelectorAll('button, [type="submit"], [role="button"]')) as HTMLElement[];
          const re = /\b(submit|save|create|send|get\s*quote|add\s*enquiry|create\s*enquiry|request)\b/i;
          const hit = btns.find((b) => re.test((b.textContent ?? '').trim()) && (b as HTMLButtonElement).offsetParent !== null);
          return hit ? (hit.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40) : '';
        })) || 'Submit';
      } catch { submitName = 'Submit'; }

      const draft = {
        portalId: pid,
        entryUrl: /^https?:\/\//.test(page.url()) ? page.url() : '',
        readySelector,
        steps: compiled.steps,
        submit: { locator: { primary: `getByRole:button[name="${submitName}"]`, fallbacks: [] }, idempotent: false },
      };
      const parsed = draftRecipeSchema.safeParse(draft);
      if (!parsed.success) {
        console.log('\n  ⚠ DRAFT NOT WRITTEN — assembled draft failed schema validation (fail-loud):');
        for (const i of parsed.error.issues) console.log(`       - ${i.path.join('.') || '<root>'}: ${i.message}`);
      } else {
        const draftPath = portalPaths(pid, fid).draft;
        try {
          mkdirSync(dirname(draftPath), { recursive: true });
          writeFileSync(draftPath, JSON.stringify(draft, null, 2), 'utf8');
          console.log(`\n  DRAFT RECIPE written → ${draftPath}`);
          console.log(`     steps: ${draft.steps.length}   ready: ${short(readySelector)}   submit(guess): "${submitName}" (you confirm at ratify)`);
          if (compileErrs.length > 0) console.log(`     ⚠ ${compileErrs.length} control(s) were REJECTED and excluded — this is a PARTIAL draft (see rejections above).`);
          const csvHint = synthesized ? `${fid}.synth.csv` : (csvArg ?? '<your.csv>');
          console.log(`\n  NEXT:  npm run dryrun -- ${pid} ${fid} ${csvHint}      # fills the live form, never submits`);
          console.log(`         npm run ratify -- ${pid} ${fid} ${csvHint}      # you approve → saves recipe v1`);
        } catch (e) {
          console.log(`\n  ⚠ could not write draft recipe: ${e instanceof Error ? e.message : e}`);
        }
      }
    }
  }

  console.log('\n(nothing was submitted)');
  process.exit(0);
}

main().catch((error: unknown) => {
  console.error('\nexplore2 failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
