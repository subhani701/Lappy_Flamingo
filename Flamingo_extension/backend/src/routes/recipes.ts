// Recipe routes (§9.4). Thin — they call the store and respond.

import { Router } from 'express';
import { readRecipe, listRecipes } from '../services/recipe-store.js';
import { log } from '../lib/logger.js';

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
