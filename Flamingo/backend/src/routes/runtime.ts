// Runtime API (§9.3) — the endpoints the run-time monitor (extension) consumes: the committed
// recipes it executes and the records it fills them with. Consolidated from the former
// recipes.ts + records.ts into one "runtime" surface; the mount paths (/recipes, /records) are
// unchanged, so this is behaviour-identical. Deterministic, no AI — the runtime plane never
// calls the model.

import { Router } from 'express';
import { readRecipe, listRecipes } from '../services/recipe-store.js';
import { listRecords, getRecord } from '../services/records/records.js';
import { httpError } from '../lib/http.js';
import { log } from '../lib/logger.js';

// --- recipes (§9.4 store, read side) ---------------------------------------
export const recipesRouter = Router();

// List every committed (active) recipe — the operator's form picker calls this on
// each popup open, so a freshly-ratified recipe appears with no extension reload.
recipesRouter.get('/', async (_req, res) => {
  const recipes = await listRecipes();
  log.info(`listed ${recipes.length} recipe(s)`);
  res.json({ recipes });
});

recipesRouter.get('/:portalId/:formId', async (req, res) => {
  const recipe = await readRecipe(req.params.portalId, req.params.formId);
  log.info(`served recipe "${req.params.portalId}/${req.params.formId}" v${recipe.version}`);
  res.json(recipe);
});

// --- records (§9.3 stand-in DB) — portal- and form-scoped ------------------
export const recordsRouter = Router();

recordsRouter.get('/:portalId/:formId', async (req, res) => {
  res.json(await listRecords(req.params.portalId, req.params.formId));
});

recordsRouter.get('/:portalId/:formId/:recordId', async (req, res) => {
  const record = await getRecord(req.params.portalId, req.params.formId, req.params.recordId);
  if (!record) throw httpError(404, `No record "${req.params.recordId}" for ${req.params.portalId}/${req.params.formId}`);
  res.json(record);
});
