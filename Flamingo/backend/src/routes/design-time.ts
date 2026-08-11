// Design-time routes — the AI-assisted endpoints (§4, §9.3).
//
// map-fields is the learner. diagnose-heal (the fixer, §6) will join it here.

import { Router } from 'express';
import { mapFields } from '../services/llm/map-fields.js';
import { selectLearningAgent, findInvalidControlReferences } from '../services/llm/learning-agent.js';
import { synthValues, type SynthControl } from '../services/llm/synth-values.js';
import { askModel, modelName } from '../services/llm/model.js';
import { httpError } from '../lib/http.js';
import { log } from '../lib/logger.js';
import { recordSchemaSchema } from '../../../shared/recipe/recipe.js';
import { agentLearningInputEnvelopeSchema, type AgentLearningInput } from '../../../shared/agent/learning-agent-contract.js';
import type { UnifiedFormModel } from '../../../shared/model/unified-form-model.js';
import { saveDraft } from '../services/recipe-store.js';

export const designTimeRouter = Router();

// Learner (§4 P1c, now Agent-Studio-backed): bind record columns to the
// structured, pre-classified Unified Form Model (G5) — the agent's entire
// view of the form. Deterministic validation wraps every call, regardless of
// which LearningAgent answered:
//   1. AgentBindingProposal schema validation (each agent already does this
//      internally; re-checked here too — a safety-critical AI-output
//      boundary is exactly where defense in depth earns its cost).
//   2. every fieldBinding's controlId either resolves to a REAL control in
//      the UFM this request carried, or is UNSUPPORTED (no real control to
//      reference at all) — the agent can never claim a binding against a
//      control it invented.
// The caller (background.ts / learn2.ts) does the THIRD gate itself
// (compileRecipe, G6) once it has readySelector/submitLocator to build a
// full CompileEnv — this route doesn't have those.
designTimeRouter.post('/map-model', async (req, res) => {
  const envelope = agentLearningInputEnvelopeSchema.safeParse(req.body);
  if (!envelope.success) {
    throw httpError(400, `invalid learning-agent request: ${envelope.error.issues.map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`).join('; ')}`);
  }
  const body = req.body as { formModel?: UnifiedFormModel; sampleRecord?: Record<string, unknown>; existingRecipe?: unknown };
  const formModel = body.formModel;
  if (!formModel || !Array.isArray(formModel.controls) || formModel.controls.length === 0) {
    throw httpError(400, 'a non-empty "formModel" (the Unified Form Model) is required');
  }

  const input: AgentLearningInput = {
    schemaVersion: envelope.data.schemaVersion,
    portalId: envelope.data.portalId,
    formId: envelope.data.formId,
    formModel,
    recordSchema: envelope.data.recordSchema,
    sampleRecord: body.sampleRecord,
    existingRecipe: (body.existingRecipe as AgentLearningInput['existingRecipe']) ?? null,
  };

  const agent = selectLearningAgent();
  const result = await agent.proposeBindings(input);

  if (!result.ok) {
    if (result.blocked) {
      log.info(`map-model: agent declined (guardrail) for "${envelope.data.portalId}/${envelope.data.formId}"`);
      return res.json({ ok: false, blocked: true, notice: result.notice });
    }
    log.info(`map-model: agent call failed for "${envelope.data.portalId}/${envelope.data.formId}": ${result.error}`);
    return res.json({ ok: false, blocked: false, error: result.error });
  }

  // Gate 2: every reference must resolve against THIS request's own UFM —
  // never trusted just because the shape parsed.
  const badRefs = findInvalidControlReferences(result.proposal, formModel);
  if (badRefs.length > 0) {
    log.info(`map-model: rejected — agent referenced ${badRefs.length} control id(s) not in the UFM (${badRefs.join(', ')})`);
    return res.json({ ok: false, blocked: false, error: `agent referenced control id(s) not present in the form model: ${badRefs.join(', ')}` });
  }

  const bound = result.proposal.fieldBindings.filter((b) => b.status !== 'UNSUPPORTED');
  log.info(`map-model: ${bound.length} bound, ${result.proposal.unresolved.length} unresolved (${formModel.controls.length} controls, ${envelope.data.recordSchema.length} columns)`);
  res.json({ ok: true, proposal: result.proposal });
});

// AI value synthesis for the NO-CSV path: given the captured controls, propose one realistic
// test-fill value per control (options are snapped to a real option). Lets a form be dry-run
// without a hand-authored record schema. Returns {values:[{controlId, column, value}]}.
designTimeRouter.post('/synth-values', async (req, res) => {
  const body = (req.body ?? {}) as { controls?: unknown };
  if (!Array.isArray(body.controls) || body.controls.length === 0) {
    throw httpError(400, 'a non-empty "controls" array (the captured form model) is required');
  }
  const controls = body.controls as SynthControl[];
  if (controls.some((c) => typeof c?.id !== 'string' || typeof c?.accessibleName !== 'string')) {
    throw httpError(400, 'each control must have string "id" and "accessibleName"');
  }
  const values = await synthValues(controls);
  log.info(`synth-values: ${values.length} value(s) for ${controls.length} control(s)`);
  res.json({ ok: true, values });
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

// Persists a learner-produced draft for review — the extension-native learner's
// equivalent of learn2.ts's writeFileSync(paths.draft, ...), reachable over
// HTTP since the extension itself has no filesystem access. Does NOT ratify:
// this only lands the draft where the existing ratify tooling already looks
// for one (portals/<portalId>/drafts/<formId>.json).
designTimeRouter.post('/draft/:portalId/:formId', async (req, res) => {
  const draft = await saveDraft(req.params.portalId, req.params.formId, req.body);
  log.info(`draft saved for "${req.params.portalId}/${req.params.formId}" (${draft.steps.length} step(s))`);
  res.json({ ok: true, draft });
});

// Confirms the backend can reach the model at all.
designTimeRouter.get('/ai/ping', async (_req, res) => {
  const reply = await askModel('Reply with exactly: connected.');
  res.json({ ok: true, model: modelName(), reply: reply.trim() });
});
