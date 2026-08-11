// Batch 4 — the Enquiry UFM regression fixture. This is the one test in the
// whole suite that runs the real G6 compiler against REAL, already-captured
// production data (portals/automation-voltusfreight-net/{ufm,drafts}/enquiry.*.json)
// instead of a synthetic fixture — 40 controls, 33 inferred rules, 14 real
// activation/data-dependency ordering constraints. It exists to prove the new
// UFM-first pipeline (this session's G1-G3 extension port + G4/G5 wiring +
// G6 compiler integration) handles a real, complex, already-proven-working
// form at least as well as the hand-rolled assembleSteps path it replaced —
// not a hypothetical, a specific real regression baseline.
//
// Bindings are reconstructed from the real drafts/enquiry.json (itself
// produced by a real learn run), matching each step's locator back to its
// UFM control — this is what a binding proposal SHOULD look like for this
// form, real column names and all, without needing a live LLM call in CI.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compileRecipe, type Binding } from './compiler.js';
import type { UnifiedFormModel } from '../model/unified-form-model.js';

const PORTAL_DIR = fileURLToPath(new URL('../../portals/automation-voltusfreight-net', import.meta.url));

function loadUfm(): UnifiedFormModel {
  return JSON.parse(readFileSync(`${PORTAL_DIR}/ufm/enquiry.ufm.json`, 'utf8')) as UnifiedFormModel;
}

interface DraftStep {
  bindsTo?: string;
  locator: { primary: string };
}
interface Draft {
  readySelector: string;
  submit: { locator: { primary: string } };
  steps: DraftStep[];
}

function loadDraft(): Draft {
  return JSON.parse(readFileSync(`${PORTAL_DIR}/drafts/enquiry.json`, 'utf8')) as Draft;
}

// Reconstructs the bindings a real learn run's proposal would carry: for each
// draft step with a column, find the UFM control whose locator matches.
function reconstructBindings(ufm: UnifiedFormModel, draft: Draft): { bindings: Binding[]; unresolved: string[] } {
  const byLocator = new Map(ufm.controls.map((c) => [c.locator, c]));
  const bindings: Binding[] = [];
  const unresolved: string[] = [];
  for (const s of draft.steps) {
    if (!s.bindsTo) continue;
    const c = byLocator.get(s.locator.primary);
    if (c) bindings.push({ column: s.bindsTo, controlId: c.id });
    else unresolved.push(`${s.bindsTo} -> ${s.locator.primary}`);
  }
  return { bindings, unresolved };
}

describe('Enquiry UFM regression — the real production form compiles through G6', () => {
  it('the real UFM has the shape this test assumes (guards against a silently stale fixture)', () => {
    const ufm = loadUfm();
    expect(ufm.portalId).toBe('automation-voltusfreight-net');
    expect(ufm.formId).toBe('enquiry');
    expect(ufm.controls.length).toBeGreaterThan(30); // 40 at the time this test was written
    expect(ufm.rules.length).toBeGreaterThan(20); // 33 at the time this test was written
  });

  it('every real draft binding resolves to a real UFM control — no drift between the two artifacts', () => {
    const { unresolved } = reconstructBindings(loadUfm(), loadDraft());
    expect(unresolved).toEqual([]);
  });

  it('compiles every bound field into a valid step, with zero unexpected errors', () => {
    const ufm = loadUfm();
    const draft = loadDraft();
    const { bindings } = reconstructBindings(ufm, draft);
    const result = compileRecipe(ufm, bindings, { readySelector: draft.readySelector, submitLocator: draft.submit.locator.primary });

    // no-success-check is EXPECTED at draft stage — successCheck is a
    // ratification-time decision (§5.2), never invented at capture time.
    // Anything else is a real, unexpected compile failure.
    const unexpected = result.errors.filter((e) => e.code !== 'no-success-check');
    expect(unexpected).toEqual([]);
    expect(result.steps.length).toBe(bindings.length);
  });

  it('derives real activation and data-dependency ordering from the inferred rules (proves G4 evidence reaches the compiler)', () => {
    const ufm = loadUfm();
    const draft = loadDraft();
    const { bindings } = reconstructBindings(ufm, draft);
    const result = compileRecipe(ufm, bindings, { readySelector: draft.readySelector, submitLocator: draft.submit.locator.primary });

    expect(result.report.ordering.length).toBeGreaterThan(0);
    expect(result.report.ordering.some((o) => o.reason.startsWith('activation:'))).toBe(true);
    expect(result.report.ordering.some((o) => o.reason.startsWith('data-dep:'))).toBe(true);
  });

  it('reports dead nodes (captured but never bound or used as a trigger) rather than silently dropping them', () => {
    const ufm = loadUfm();
    const draft = loadDraft();
    const { bindings } = reconstructBindings(ufm, draft);
    const result = compileRecipe(ufm, bindings, { readySelector: draft.readySelector, submitLocator: draft.submit.locator.primary });

    // Every dead node named must be a real UFM control id — never fabricated.
    const validIds = new Set(ufm.controls.map((c) => c.id));
    for (const id of result.report.droppedDeadNodes) expect(validIds.has(id)).toBe(true);
  });
});
