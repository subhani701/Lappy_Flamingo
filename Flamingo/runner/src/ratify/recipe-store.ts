// The recipe store (design doc §9.4) — a VERSIONED, append-only home for ratified
// recipes. A recipe is a contract that drives a real browser toward a binding
// booking; overwriting a ratified one in place would destroy the audit trail and
// make "which contract booked this?" unanswerable. So the store keeps every
// version:
//
//   recipes/<formId>.v1.json   ← immutable, never rewritten once committed
//   recipes/<formId>.v2.json   ← the next ratification (or a heal, §6)
//   recipes/<formId>.json      ← the ACTIVE pointer: a copy of the latest version
//
// The monitor reads the active pointer (zero knowledge of versions). Ratification
// and healing append a new version and re-point. The pure helpers below (version
// math, path shape, parsing) are unit-tested offline; only commit/read touch fs.

import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { recipeSchema, type Recipe } from '../../../shared/recipe/recipe.js';

// A committed version file is "<formId>.v<N>.json". The active pointer
// "<formId>.json" is deliberately NOT matched here — it is a copy, not a version.
const versionFileRe = (formId: string): RegExp =>
  new RegExp(`^${formId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.v(\\d+)\\.json$`);

// PURE: the next version number given the versions already on disk. Empty → 1.
export function nextVersion(existing: readonly number[]): number {
  return existing.length === 0 ? 1 : Math.max(...existing) + 1;
}

// PURE: parse the version numbers out of a directory listing. Ignores the active
// pointer and any unrelated file. Sorted ascending.
export function parseVersions(fileNames: readonly string[], formId: string): number[] {
  const re = versionFileRe(formId);
  return fileNames
    .map((f) => re.exec(f))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => Number(m[1]))
    .sort((a, b) => a - b);
}

// PURE: the on-disk name of one version file.
export function versionFileName(formId: string, version: number): string {
  return `${formId}.v${version}.json`;
}

// --- fs-touching -----------------------------------------------------------

// Versions currently committed for a form (reads recipes/). Missing dir → [].
export function listVersions(recipesDir: string, formId: string): number[] {
  let names: string[];
  try {
    names = readdirSync(recipesDir);
  } catch {
    return [];
  }
  return parseVersions(names, formId);
}

// The active recipe (the pointer), validated, or null if none committed yet.
export function readActiveRecipe(activePath: string): Recipe | null {
  if (!existsSync(activePath)) return null;
  return recipeSchema.parse(JSON.parse(readFileSync(activePath, 'utf8')));
}

export interface CommitResult {
  version: number;
  versionPath: string; // the immutable versioned artifact
  activePath: string; //  the pointer the monitor reads
}

// Append `recipe` to the store as a new immutable version and re-point active to
// it. The recipe's own `version` field MUST equal the computed next version (the
// caller stamps it before validating) — a mismatch is a programming error and
// throws rather than committing an inconsistent artifact. Refuses to overwrite an
// existing version file (immutability, §9.4).
export function commitRecipe(recipesDir: string, formId: string, recipe: Recipe): CommitResult {
  const expected = nextVersion(listVersions(recipesDir, formId));
  if (recipe.version !== expected) {
    throw new Error(`recipe.version ${recipe.version} != next store version ${expected}; stamp the version before committing`);
  }
  mkdirSync(recipesDir, { recursive: true });
  const versionPath = path.join(recipesDir, versionFileName(formId, recipe.version));
  if (existsSync(versionPath)) {
    throw new Error(`${versionPath} already exists — version files are immutable and must never be rewritten`);
  }
  const activePath = path.join(recipesDir, `${formId}.json`);
  const json = JSON.stringify(recipe, null, 2);
  writeFileSync(versionPath, json, 'utf8'); // immutable artifact first
  writeFileSync(activePath, json, 'utf8'); //  then re-point active
  return { version: recipe.version, versionPath, activePath };
}
