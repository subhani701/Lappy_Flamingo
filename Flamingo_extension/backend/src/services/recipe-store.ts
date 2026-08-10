// The recipe store (§9.4) — read side. The backend "owns the recipe store"
// (§9.3); this module is the only place that touches recipe files on disk.
// The returned recipe is validated against the shared contract, so callers
// receive a typed, trusted Recipe.

import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../lib/config.js';
import { httpError } from '../lib/http.js';
import { recipeSchema, type Recipe } from '../../../shared/recipe.js';

// Portal and form ids are plain names like "calogi" / "booking". Checked before
// ever used to build a file path — otherwise "../../etc/passwd" would read
// arbitrary files.
const VALID_ID = /^[a-z0-9-]+$/;

export async function readRecipe(portalId: string, formId: string): Promise<Recipe> {
  if (!VALID_ID.test(portalId) || !VALID_ID.test(formId)) {
    throw httpError(400, 'Invalid portalId or formId');
  }

  const file = path.join(config.portalsDir, portalId, 'recipes', `${formId}.json`);

  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      throw httpError(404, `No recipe for form "${portalId}/${formId}"`);
    }
    throw error;
  }

  // Even a stored recipe is validated on read — a file could have been edited
  // by hand into an invalid state.
  const parsed = recipeSchema.safeParse(raw);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`);
    throw httpError(500, `Stored recipe "${portalId}/${formId}" is invalid:\n- ${problems.join('\n- ')}`);
  }

  return parsed.data;
}

// A committed recipe, summarised for the operator's form picker (§9.4). Scans
// every portal's recipes/ for ACTIVE pointers (`<formId>.json`, never the
// immutable `<formId>.vN.json` versions). Lets the extension list freshly-ratified
// recipes with no reload — it just re-fetches this list when the popup opens.
export interface RecipeSummary {
  portalId: string;
  formId: string;
  version: number;
  createdBy: string;
  formName: string; // display name from the ready-check heading, else the formId
  steps: number;
}

function formNameOf(readySelector: string, formId: string): string {
  const m = /name="([^"]+)"/.exec(readySelector);
  return (m?.[1] ?? formId).trim() || formId;
}

export async function listRecipes(): Promise<RecipeSummary[]> {
  const out: RecipeSummary[] = [];
  let portals: string[];
  try {
    portals = await readdir(config.portalsDir);
  } catch {
    return out;
  }
  for (const portalId of portals) {
    if (!VALID_ID.test(portalId)) continue;
    const recipesDir = path.join(config.portalsDir, portalId, 'recipes');
    let files: string[];
    try {
      files = await readdir(recipesDir);
    } catch {
      continue; // portal has no recipes/ yet
    }
    for (const file of files) {
      // Active pointer only: "<formId>.json" — the ".v<N>.json" versions have a
      // dot before "v" and so never match this pattern.
      const match = /^([a-z0-9-]+)\.json$/.exec(file);
      if (!match) continue;
      try {
        const raw = JSON.parse(await readFile(path.join(recipesDir, file), 'utf8'));
        const parsed = recipeSchema.safeParse(raw);
        if (!parsed.success) continue;
        out.push({
          portalId,
          formId: match[1]!,
          version: parsed.data.version,
          createdBy: parsed.data.createdBy,
          formName: formNameOf(parsed.data.readySelector, match[1]!),
          steps: parsed.data.steps.length,
        });
      } catch {
        /* skip an unreadable file */
      }
    }
  }
  return out.sort((a, b) => a.portalId.localeCompare(b.portalId) || a.formName.localeCompare(b.formName));
}
