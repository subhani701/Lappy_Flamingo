// Design-time routes — the AI-assisted endpoints (§4, §9.3).
//
// map-fields is the learner. diagnose-heal (the fixer, §6) will join it here.

import { Router } from 'express';
import { mapFields } from '../services/map-fields.js';
import { mapModel } from '../services/map-model.js';
import { askModel, modelName } from '../services/model.js';
import { generateSampleValues, type SampleField } from '../services/sample-values.js';
import { suggestExploration, type SuggestControl } from '../services/explore-suggest.js';
import { classifyWidgetWithAI, type WidgetSignals } from '../services/classify-widget.js';
import { strategyOverrides, type OverrideControl } from '../services/strategy-overrides.js';
import { httpError } from '../lib/http.js';
import { log } from '../lib/logger.js';
import { recordSchemaSchema } from '../../../shared/recipe.js';
import type { IdentifiedControl } from '../../../shared/form-model.js';

export const designTimeRouter = Router();

// Learner v2 (§4 P1c): bind columns to a STRUCTURED, pre-classified form model.
// The LLM only maps column→controlId; assembly + coverage are deterministic in
// the caller. Returns {mappings, unmatched} covering every column.
designTimeRouter.post('/map-model', async (req, res) => {
  const body = (req.body ?? {}) as { controls?: unknown; recordSchema?: unknown; hint?: unknown };
  if (!Array.isArray(body.controls) || body.controls.length === 0) {
    throw httpError(400, 'a non-empty "controls" array (the structured form model) is required');
  }
  const schema = recordSchemaSchema.safeParse(body.recordSchema);
  if (!schema.success) throw httpError(400, 'a "recordSchema" array of {field, type} is required');

  const controls = body.controls as IdentifiedControl[];
  if (controls.some((c) => typeof c?.id !== 'string' || typeof c?.accessibleName !== 'string')) {
    throw httpError(400, 'each control must have string "id" and "accessibleName"');
  }

  const hint = typeof body.hint === 'string' ? body.hint : undefined;
  const mapping = await mapModel(controls, schema.data, hint);
  log.info(`map-model: ${mapping.mappings.length} mapped, ${mapping.unmatched.length} unmatched (${controls.length} controls, ${schema.data.length} columns)${hint ? ' [hinted]' : ''}`);
  res.json({ ok: true, mapping });
});

// §4.1 step 3 / §9.3 "map-fields": draft a recipe from a page snapshot and the
// record schema. Both are inputs — the endpoint is not tied to any portal.
designTimeRouter.post('/map-fields', async (req, res) => {
  const body = (req.body ?? {}) as {
    snapshot?: unknown;
    portalId?: unknown;
    recordSchema?: unknown;
    submitCandidates?: unknown;
  };

  if (typeof body.snapshot !== 'string' || body.snapshot.length === 0) {
    throw httpError(400, 'a "snapshot" string is required');
  }
  if (typeof body.portalId !== 'string' || body.portalId.length === 0) {
    throw httpError(400, 'a "portalId" string is required');
  }

  const schema = recordSchemaSchema.safeParse(body.recordSchema);
  if (!schema.success) {
    throw httpError(400, 'a "recordSchema" array of {field, type} is required');
  }

  // Optional: the buttons the normalizer found on the form. Used to reject a
  // submit the model invented. Absent → the submit gate is skipped.
  const submitCandidates = Array.isArray(body.submitCandidates)
    ? body.submitCandidates.filter((c): c is string => typeof c === 'string')
    : [];

  const draft = await mapFields(body.snapshot, body.portalId, schema.data, submitCandidates);
  log.info(`map-fields drafted ${draft.steps.length} step(s) for "${body.portalId}" (${schema.data.length} record fields)`);
  res.json({ ok: true, draft });
});

// Dry-run sample values (§4.1 step 4) — for CSV-free learning, invent one realistic
// value per learned field so the dry-run can fill the real form. AI-first with a
// deterministic fallback; these values are for dry-run only and never submitted.
designTimeRouter.post('/sample-values', async (req, res) => {
  const body = (req.body ?? {}) as { fields?: unknown; hint?: unknown };
  if (!Array.isArray(body.fields) || body.fields.length === 0) {
    throw httpError(400, 'a non-empty "fields" array is required');
  }
  const fields = (body.fields as SampleField[]).filter((f) => typeof f?.field === 'string' && typeof f?.widgetClass === 'string');
  const result = await generateSampleValues(fields, typeof body.hint === 'string' ? body.hint : undefined);
  log.info(`sample-values: ${Object.keys(result.values).length} value(s) (${result.source})`);
  res.json({ ok: true, ...result });
});

// AI-guided exploration (G7): suggest which control+value to set to reveal more
// fields. Used by the extension's learn loop when deterministic exploration stalls.
designTimeRouter.post('/explore-suggest', async (req, res) => {
  const body = (req.body ?? {}) as { controls?: unknown; unmatched?: unknown; tried?: unknown; reveals?: unknown; hint?: unknown };
  if (!Array.isArray(body.controls)) throw httpError(400, 'a "controls" array is required');
  const controls = (body.controls as SuggestControl[]).filter((c) => typeof c?.locator === 'string' && typeof c?.label === 'string');
  const strArr = (v: unknown): string[] => (Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === 'string') : []);
  const result = await suggestExploration(controls, strArr(body.unmatched), strArr(body.tried), strArr(body.reveals), typeof body.hint === 'string' ? body.hint : undefined);
  log.info(`explore-suggest: ${result.suggestions.length} suggestion(s) (${result.source})`);
  res.json({ ok: true, ...result });
});

// AI widget-strategy resolver: how should the runtime drive this unknown control?
designTimeRouter.post('/classify-widget', async (req, res) => {
  const body = (req.body ?? {}) as { signals?: unknown; hint?: unknown };
  const s = body.signals as WidgetSignals | undefined;
  if (!s || typeof s.tag !== 'string' || typeof s.accessibleName !== 'string') {
    throw httpError(400, 'a "signals" object with tag + accessibleName is required');
  }
  const hint = typeof body.hint === 'string' ? body.hint : undefined;
  const strategy = await classifyWidgetWithAI(s, hint);
  log.info(`classify-widget "${s.accessibleName}" → ${strategy.supported ? strategy.action : 'unsupported'} (${strategy.source})`);
  res.json({ ok: true, strategy });
});

// AI strategy-overrides: turn operator guidance into changes to HOW controls take
// input (fill → combobox, etc.). Applied by the extension before binding/dry-run.
designTimeRouter.post('/strategy-overrides', async (req, res) => {
  const body = (req.body ?? {}) as { controls?: unknown; hint?: unknown };
  if (!Array.isArray(body.controls)) throw httpError(400, 'a "controls" array is required');
  const controls = (body.controls as OverrideControl[]).filter((c) => typeof c?.locator === 'string' && typeof c?.label === 'string');
  const hint = typeof body.hint === 'string' ? body.hint : '';
  const result = await strategyOverrides(controls, hint);
  log.info(`strategy-overrides: ${result.overrides.length} change(s) (${result.source})`);
  res.json({ ok: true, ...result });
});

// Flow trace — the extension streams one event per pipeline step (capture, each
// exploration probe, binding, each dry-run field, …) so the WHOLE learn flow is
// visible in the backend console as it happens, as evidence for debugging. Each
// event carries a monotonic seq so nothing is lost or mis-ordered even on a crash.
designTimeRouter.post('/trace', (req, res) => {
  const e = (req.body ?? {}) as { run?: string; seq?: number; phase?: string; level?: string; msg?: string; data?: unknown };
  const run = String(e.run ?? '?').slice(-6);
  const seq = String(e.seq ?? 0).padStart(3, '0');
  const phase = String(e.phase ?? '').toUpperCase().padEnd(9);
  const mark = e.level === 'error' ? '✗' : e.level === 'warn' ? '!' : e.level === 'ok' ? '✓' : '·';
  let line = `[trace ${run} #${seq}] ${mark} ${phase} ${String(e.msg ?? '')}`;
  if (e.data !== undefined && e.data !== null) {
    const d = typeof e.data === 'string' ? e.data : JSON.stringify(e.data);
    if (d && d !== '{}') line += `  ${d}`;
  }
  console.log(line);
  res.json({ ok: true });
});

// Learn report — the extension posts what it captured + missed at the end of every
// learn run; we print a copy-pasteable block to the backend console so it can be
// shared for debugging. Purely diagnostic; stores nothing.
interface ReportControl { name: string; widgetClass: string; action: string; locator: string; revealedBy?: string }
designTimeRouter.post('/learn-report', (req, res) => {
  const r = (req.body ?? {}) as {
    portalId?: string; formId?: string; mode?: string; hint?: string; ok?: boolean; error?: string; proposalId?: string;
    controls?: ReportControl[]; reveals?: Array<{ trigger: string; revealed: string[] }>; missed?: string[];
    coverage?: { pct?: number; mapped?: number; columns?: number; passed?: boolean };
    dryRun?: { held?: number; total?: number; source?: string; fails?: Array<{ id: string; note?: string }> };
    edges?: number; rules?: number;
    irreversible?: Array<{ trigger: string; extra: string[] }>;
    depthCapped?: string[];
  };
  const controls = r.controls ?? [];
  const base = controls.filter((c) => !c.revealedBy);
  const revealed = controls.filter((c) => c.revealedBy);
  const pct = r.coverage?.pct !== undefined ? `${Math.round(r.coverage.pct * 100)}%` : '—';
  const L: string[] = [];
  L.push('');
  L.push(`════════ LEARN REPORT · ${r.portalId ?? '?'}/${r.formId ?? '?'} · ${r.mode ?? '?'} ${r.ok ? '' : '· FAILED'}════════`);
  if (r.hint) L.push(`hint: ${r.hint}`);
  if (r.error) L.push(`error: ${r.error}`);
  L.push(`captured: ${controls.length} controls (${base.length} base, ${revealed.length} revealed) · reveals: ${r.reveals?.length ?? 0} · edges: ${r.edges ?? 0} · rules: ${r.rules ?? 0}`);
  L.push(`coverage: ${pct} (${r.coverage?.mapped ?? '?'}/${r.coverage?.columns ?? '?'}) · gate: ${r.coverage?.passed ? 'PASS' : 'NEEDS REVIEW'}`);
  if (r.dryRun) L.push(`dry-run: ${r.dryRun.held ?? '?'}/${r.dryRun.total ?? '?'} held (${r.dryRun.source ?? '—'} values)`);
  if (r.proposalId) L.push(`proposal: ${r.proposalId}`);
  L.push('');
  L.push('CAPTURED CONTROLS:');
  for (const c of controls) {
    L.push(`  [${c.widgetClass}/${c.action}]`.padEnd(28) + ` ${c.name}`.padEnd(40) + `  ${c.locator}` + (c.revealedBy ? `   (via ${c.revealedBy})` : ''));
  }
  if (r.reveals?.length) {
    L.push('');
    L.push('REVEALS (branches opened):');
    for (const rv of r.reveals) L.push(`  ${rv.trigger} → ${rv.revealed.join(', ')}`);
  }
  if (r.missed?.length) {
    L.push('');
    L.push(`MISSED (${r.missed.length}) — could not capture / map / drive:`);
    for (const m of r.missed) L.push(`  · ${m}`);
  }
  if (r.irreversible?.length) {
    L.push('');
    L.push(`IRREVERSIBLE PROBES (${r.irreversible.length}) — did not fully revert, form left mutated:`);
    for (const ir of r.irreversible) L.push(`  ⚠ ${ir.trigger} — ${ir.extra.length} extra control(s): ${ir.extra.slice(0, 5).join(', ')}${ir.extra.length > 5 ? ', …' : ''}`);
  }
  if (r.depthCapped?.length) {
    L.push('');
    L.push(`DEPTH-CAPPED (${r.depthCapped.length}) — revealed fields at the exploration depth ceiling, may hide more:`);
    for (const trigger of r.depthCapped) L.push(`  ⚠ ${trigger}`);
  }
  const fails = r.dryRun?.fails ?? [];
  if (fails.length) {
    L.push('');
    L.push(`DRY-RUN MISSES (${fails.length}):`);
    for (const f of fails) L.push(`  ✗ ${f.id} — ${f.note ?? 'failed'}`);
  }
  L.push('════════════════════════════════════════════════════════════');
  L.push('');
  console.log(L.join('\n'));
  res.json({ ok: true });
});

// Confirms the backend can reach the model at all.
designTimeRouter.get('/ai/ping', async (_req, res) => {
  const reply = await askModel('Reply with exactly: connected.');
  res.json({ ok: true, model: modelName(), reply: reply.trim() });
});
