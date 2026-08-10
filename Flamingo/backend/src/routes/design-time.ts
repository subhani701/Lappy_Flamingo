// Design-time routes — the AI-assisted endpoints (§4, §9.3).
//
// map-fields is the learner. diagnose-heal (the fixer, §6) will join it here.

import { Router } from 'express';
import { mapFields } from '../services/llm/map-fields.js';
import { mapModel } from '../services/llm/map-model.js';
import { synthValues, type SynthControl } from '../services/llm/synth-values.js';
import { askModel, modelName } from '../services/llm/model.js';
import { httpError } from '../lib/http.js';
import { log } from '../lib/logger.js';
import { recordSchemaSchema } from '../../../shared/recipe/recipe.js';
import type { IdentifiedControl } from '../../../shared/model/form-model.js';
import { saveDraft } from '../services/recipe-store.js';

export const designTimeRouter = Router();

// Learner v2 (§4 P1c): bind columns to a STRUCTURED, pre-classified form model.
// The LLM only maps column→controlId; assembly + coverage are deterministic in
// the caller. Returns {mappings, unmatched} covering every column.
designTimeRouter.post('/map-model', async (req, res) => {
  const body = (req.body ?? {}) as { controls?: unknown; recordSchema?: unknown };
  if (!Array.isArray(body.controls) || body.controls.length === 0) {
    throw httpError(400, 'a non-empty "controls" array (the structured form model) is required');
  }
  const schema = recordSchemaSchema.safeParse(body.recordSchema);
  if (!schema.success) throw httpError(400, 'a "recordSchema" array of {field, type} is required');

  const controls = body.controls as IdentifiedControl[];
  if (controls.some((c) => typeof c?.id !== 'string' || typeof c?.accessibleName !== 'string')) {
    throw httpError(400, 'each control must have string "id" and "accessibleName"');
  }

  const mapping = await mapModel(controls, schema.data);
  log.info(`map-model: ${mapping.mappings.length} mapped, ${mapping.unmatched.length} unmatched (${controls.length} controls, ${schema.data.length} columns)`);
  res.json({ ok: true, mapping });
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
