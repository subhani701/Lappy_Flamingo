// §9.4 versioned recipe store — a ratification APPENDS an immutable version and
// re-points the active pointer; it never overwrites a committed contract.
import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { nextVersion, parseVersions, versionFileName, listVersions, readActiveRecipe, commitRecipe } from './recipe-store.js';
import { recipeSchema, type Recipe } from '../../../shared/recipe/recipe.js';

function makeRecipe(version: number): Recipe {
  return recipeSchema.parse({
    portalId: 'demo',
    version,
    createdBy: 'human',
    createdAt: '2026-07-28T00:00:00.000Z',
    entryUrl: '',
    readySelector: 'css:form',
    steps: [{ id: 'name', bindsTo: 'Name', locator: { primary: 'getByLabel:Name' }, action: 'fill', idempotent: true }],
    submit: { locator: { primary: 'getByRole:button[name="Save"]' }, idempotent: false },
    successCheck: { confirmationRegex: '^X-\\d+$', readFrom: 'css:body', mustContainText: ['saved'], errorMarkers: ['error'] },
    healingPolicy: { autoHealActions: ['fill'], neverAutoHeal: ['submit'], minConfidence: 0.8, retryBudget: 2 },
  });
}

describe('§9.4 store — pure version math', () => {
  it('nextVersion is 1 on an empty store, else max+1', () => {
    expect(nextVersion([])).toBe(1);
    expect(nextVersion([1])).toBe(2);
    expect(nextVersion([1, 2, 5])).toBe(6); // gap-tolerant
  });

  it('parseVersions ignores the active pointer and unrelated files', () => {
    const files = ['form.v1.json', 'form.v2.json', 'form.json', 'other.v9.json', 'form.v1.json.bak'];
    expect(parseVersions(files, 'form')).toEqual([1, 2]);
  });

  it('versionFileName is <formId>.v<N>.json', () => {
    expect(versionFileName('enquiry', 3)).toBe('enquiry.v3.json');
  });
});

describe('§9.4 store — commit is append-only and re-points active', () => {
  it('first commit writes v1 + active; second appends v2 + re-points; v1 untouched', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'store-'));
    expect(listVersions(dir, 'form')).toEqual([]);

    const r1 = commitRecipe(dir, 'form', makeRecipe(nextVersion(listVersions(dir, 'form'))));
    expect(r1.version).toBe(1);
    expect(existsSync(path.join(dir, 'form.v1.json'))).toBe(true);
    expect(readActiveRecipe(path.join(dir, 'form.json'))?.version).toBe(1);
    const v1Bytes = readFileSync(r1.versionPath, 'utf8');

    const r2 = commitRecipe(dir, 'form', makeRecipe(nextVersion(listVersions(dir, 'form'))));
    expect(r2.version).toBe(2);
    expect(listVersions(dir, 'form')).toEqual([1, 2]);
    expect(readActiveRecipe(path.join(dir, 'form.json'))?.version).toBe(2); // active now v2
    expect(readFileSync(r1.versionPath, 'utf8')).toBe(v1Bytes); // v1 immutable
  });

  it('refuses to overwrite an existing version file (immutability)', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'store-'));
    writeFileSync(path.join(dir, 'form.v1.json'), '{}', 'utf8'); // pretend a v1 exists but is unlisted-shaped
    // a recipe stamped v1 now collides — but nextVersion already sees v1, so a
    // correctly-stamped recipe is v2. Force the collision to prove the guard:
    expect(() => commitRecipe(dir, 'form', makeRecipe(1))).toThrow(/next store version/);
  });

  it('rejects a version/store mismatch rather than committing an inconsistent artifact', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'store-'));
    expect(() => commitRecipe(dir, 'form', makeRecipe(5))).toThrow(/!= next store version 1/);
    expect(readdirSync(dir)).toEqual([]); // nothing written
  });

  it('readActiveRecipe returns null when no recipe is committed', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'store-'));
    expect(readActiveRecipe(path.join(dir, 'form.json'))).toBeNull();
  });
});
