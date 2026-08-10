// Proposal queue (§4.1 step 5, §6.3) — the approval gate that keeps the design's
// core safety invariant intact now that learning runs UNATTENDED in the extension:
// the learner never commits a live recipe. It POSTs a PROPOSED recipe here; a human
// later ratifies it, and only then is it compiled into a versioned, live recipe.
//
//   portals/<portalId>/proposals/<id>.json              ← queued proposals (active)
//   portals/<portalId>/proposals/superseded/<id>.json   ← older 'proposed' re-learns,
//                                                          never deleted, just out of the way
//   portals/<portalId>/proposals/archive/<id>.json      ← ratified/rejected (audit trail)
//   portals/<portalId>/recipes/<formId>.vN.json + <formId>.json  ← committed on ratify
//
// This module is the only place that touches proposal files, and the only backend
// writer of committed recipes (mirrors runner/src/recipe-store.ts commit rules:
// immutable version files + an active pointer, §9.4).

import { readdirSync, readFileSync, mkdirSync, existsSync, renameSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { config } from '../lib/config.js';
import { httpError } from '../lib/http.js';
import { atomicWriteFileSync } from '../lib/atomic-write.js';
import { withLock } from '../lib/keyed-lock.js';
import { checkFormIdentity, type FormIdentity, type IdentityWarning } from '../../../shared/form-identity.js';
import {
  recipeSchema,
  draftRecipeSchema,
  type Recipe,
  type DraftRecipe,
  type SuccessCheck,
} from '../../../shared/recipe.js';

const VALID_ID = /^[a-z0-9-]+$/;

// The learner cannot see the confirmation page (it lives past submit), so a
// proposal carries no successCheck. A human supplies the real one at ratify; until
// then this permissive placeholder keeps the recipe schema-valid (matches the
// project's current successCheck state — a real one is tuned from a captured
// confirmation page, §5.2).
const DEFAULT_SUCCESS_CHECK: SuccessCheck = {
  confirmationRegex: '.+',
  readFrom: 'css:body',
  mustContainText: [],
  errorMarkers: [],
};

// Healing policy is a SAFETY decision, never the model's (§3.1). Submit can never
// be auto-healed.
const DEFAULT_HEALING_POLICY = {
  autoHealActions: ['fill', 'select', 'check', 'combobox', 'select-by-click'],
  neverAutoHeal: ['submit'],
  minConfidence: 0.8,
  retryBudget: 2,
} as const;

export type ProposalStatus = 'proposed' | 'ratified' | 'rejected';

export interface Proposal {
  id: string;
  portalId: string;
  formId: string;
  formName: string;
  status: ProposalStatus;
  createdAt: string;
  ratifiedAt?: string;
  ratifiedVersion?: number;
  draft: DraftRecipe;
  // Rich learning artifacts the human reviews before ratifying — provenance, not
  // executed at run time. Stored opaquely (the extension is their author).
  model?: unknown; // { meta, controls }
  coverage?: unknown; // CoverageReport
  rules?: unknown; // RuleModel (G4)
  dryRun?: unknown; // { held, total, steps }
  validation?: unknown; // field-level validation probes (learn/validate.ts) — never a submit, always reversible
  // Set at save time when this form's URL/heading looks like it collides with
  // (same formId, different form) or fragments (different formId, same form)
  // another form already known on this portal. Always advisory — never blocks.
  identityWarnings?: IdentityWarning[];
}

function proposalsDir(portalId: string): string {
  return path.join(config.portalsDir, portalId, 'proposals');
}
function supersededDir(portalId: string): string {
  return path.join(proposalsDir(portalId), 'superseded');
}
function archiveDir(portalId: string): string {
  return path.join(proposalsDir(portalId), 'archive');
}
function recipesDir(portalId: string): string {
  return path.join(config.portalsDir, portalId, 'recipes');
}

// The three places a proposal file for one portal can live, active dir first
// (the common case, so lookups for an in-flight proposal stay cheap).
function candidateDirs(portalId: string): string[] {
  return [proposalsDir(portalId), archiveDir(portalId), supersededDir(portalId)];
}

// Derive a display name from the ready-check heading, else the formId.
function formNameOf(readySelector: string, formId: string): string {
  const m = /name="([^"]+)"/.exec(readySelector);
  return (m?.[1] ?? formId).trim() || formId;
}

interface SaveInput {
  portalId: string;
  formId: string;
  draft: unknown;
  model?: unknown;
  coverage?: unknown;
  rules?: unknown;
  dryRun?: unknown;
  validation?: unknown;
}

// Every proposal currently on disk for a portal (any status, any of the three
// directories) — used both to list the review queue and to build the identity
// comparison set for a freshly-saved proposal. Bounded by how many forms a
// portal actually has; reads every file's body once (no lighter path exists,
// since entryUrl/heading live inside the JSON, not the filename).
function allProposalsForPortal(portalId: string): Proposal[] {
  const out: Proposal[] = [];
  for (const dir of candidateDirs(portalId)) {
    let files: string[];
    try {
      files = readdirSync(dir);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      try {
        out.push(JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as Proposal);
      } catch {
        /* skip an unreadable file */
      }
    }
  }
  return out;
}

// The most recent proposal's identity per DISTINCT formId on this portal —
// what checkFormIdentity compares a new save/ratify against. Only the newest
// per formId matters: that's "what this formId currently means" today.
function existingIdentities(portalId: string): FormIdentity[] {
  const byFormId = new Map<string, Proposal>();
  for (const p of allProposalsForPortal(portalId)) {
    const prior = byFormId.get(p.formId);
    if (!prior || p.createdAt > prior.createdAt) byFormId.set(p.formId, p);
  }
  return [...byFormId.values()].map((p) => ({ formId: p.formId, heading: p.formName, entryUrl: p.draft.entryUrl }));
}

// A captured control's live DOM value should never reach this far for a
// password field — extension/src/learn/capture.ts and runner/src/extract.ts
// both refuse to read it at the source. This is the backstop, not the fix: if
// either of those regresses (or a future capture path forgets the guard), a
// proposal carrying one must never be written to disk. Loud failure here beats
// a silent leak into a committed fixture (see docs/journal/Task.md 2026-08-09).
function assertNoLeakedSecrets(model: unknown): void {
  if (!model || typeof model !== 'object') return;
  const controls = (model as { controls?: unknown }).controls;
  if (!Array.isArray(controls)) return;
  for (const c of controls) {
    if (!c || typeof c !== 'object') continue;
    const type = (c as { type?: unknown }).type;
    const value = (c as { value?: unknown }).value;
    if (type === 'password' && typeof value === 'string' && value !== '') {
      throw httpError(500, 'Refusing to save proposal: a captured control has type="password" with a non-empty value — this must never be persisted.');
    }
  }
}

// Persist a freshly-learned proposal. The draft is validated against the shared
// contract so a malformed learn can never enter the queue.
export function saveProposal(input: SaveInput): Proposal {
  const { portalId, formId } = input;
  if (!VALID_ID.test(portalId) || !VALID_ID.test(formId)) throw httpError(400, 'Invalid portalId or formId');

  const parsed = draftRecipeSchema.safeParse(input.draft);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`);
    throw httpError(422, `Proposed draft is invalid:\n- ${problems.join('\n- ')}`);
  }
  assertNoLeakedSecrets(input.model);

  const createdAt = new Date().toISOString();
  // A random suffix, not just the millisecond timestamp: two same-form learns
  // finishing within the same millisecond would otherwise collide and the
  // second save would silently clobber the first proposal file.
  const id = `${portalId}__${formId}__${Date.now()}-${randomBytes(3).toString('hex')}`;
  const formName = formNameOf(parsed.data.readySelector, formId);

  const identityWarnings = checkFormIdentity({ formId, heading: formName, entryUrl: parsed.data.entryUrl }, existingIdentities(portalId));

  const proposal: Proposal = {
    id,
    portalId,
    formId,
    formName,
    status: 'proposed',
    createdAt,
    draft: parsed.data,
    model: input.model,
    coverage: input.coverage,
    rules: input.rules,
    dryRun: input.dryRun,
    validation: input.validation,
    ...(identityWarnings.length > 0 ? { identityWarnings } : {}),
  };

  const dir = proposalsDir(portalId);
  mkdirSync(dir, { recursive: true });
  atomicWriteFileSync(path.join(dir, `${id}.json`), JSON.stringify(proposal, null, 2));

  supersedeOldProposals(portalId, formId);

  return proposal;
}

// Keep only the newest K still-`proposed` proposals per portalId/formId in the
// active directory; move older ones to superseded/ (never deleted). Every
// re-learn / re-learn-with-hint iteration used to leave a full proposal file
// behind forever — this is what stops that from accumulating without bound.
function supersedeOldProposals(portalId: string, formId: string): void {
  const dir = proposalsDir(portalId);
  let files: string[];
  try {
    files = readdirSync(dir);
  } catch {
    return;
  }
  const entries: Array<{ file: string; proposal: Proposal }> = [];
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    try {
      const proposal = JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as Proposal;
      if (proposal.formId === formId && proposal.status === 'proposed') entries.push({ file, proposal });
    } catch {
      /* skip an unreadable file */
    }
  }
  entries.sort((a, b) => b.proposal.createdAt.localeCompare(a.proposal.createdAt));
  const overflow = entries.slice(config.retentionKeepProposalsPerForm);
  if (overflow.length === 0) return;
  const dest = supersededDir(portalId);
  mkdirSync(dest, { recursive: true });
  for (const { file } of overflow) {
    try {
      renameSync(path.join(dir, file), path.join(dest, file));
    } catch {
      /* best-effort — a file that vanished between listing and moving is not fatal */
    }
  }
}

function findProposalPath(portalId: string, id: string): string | null {
  for (const dir of candidateDirs(portalId)) {
    const p = path.join(dir, `${id}.json`);
    if (existsSync(p)) return p;
  }
  return null;
}

function readProposalFile(portalId: string, id: string): Proposal | null {
  const filePath = findProposalPath(portalId, id);
  if (!filePath) return null;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as Proposal;
  } catch {
    return null;
  }
}

// The portalId is the id's first segment (`<portalId>__<formId>__<ts>-<rand>`).
function portalOf(id: string): string {
  return id.split('__')[0] ?? '';
}

export function getProposal(id: string): Proposal {
  const portalId = portalOf(id);
  if (!VALID_ID.test(portalId)) throw httpError(400, 'Invalid proposal id');
  const p = readProposalFile(portalId, id);
  if (!p) throw httpError(404, `No proposal "${id}"`);
  return p;
}

export interface ProposalSummary {
  id: string;
  portalId: string;
  formId: string;
  formName: string;
  status: ProposalStatus;
  createdAt: string;
  steps: number;
  ratifiedVersion?: number;
  identityWarnings?: IdentityWarning[];
}

export function listProposals(status?: ProposalStatus): ProposalSummary[] {
  const out: ProposalSummary[] = [];
  let portals: string[];
  try {
    portals = readdirSync(config.portalsDir);
  } catch {
    return out;
  }
  for (const portalId of portals) {
    if (!VALID_ID.test(portalId)) continue;
    for (const p of allProposalsForPortal(portalId)) {
      if (status && p.status !== status) continue;
      out.push({
        id: p.id,
        portalId: p.portalId,
        formId: p.formId,
        formName: p.formName,
        status: p.status,
        createdAt: p.createdAt,
        steps: p.draft.steps.length,
        ...(p.ratifiedVersion !== undefined ? { ratifiedVersion: p.ratifiedVersion } : {}),
        ...(p.identityWarnings && p.identityWarnings.length > 0 ? { identityWarnings: p.identityWarnings } : {}),
      });
    }
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// --- versioned commit (mirrors runner recipe-store §9.4) -------------------

const versionFileRe = (formId: string): RegExp =>
  new RegExp(`^${formId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.v(\\d+)\\.json$`);

function nextVersion(recipesPath: string, formId: string): number {
  let names: string[];
  try {
    names = readdirSync(recipesPath);
  } catch {
    return 1;
  }
  const re = versionFileRe(formId);
  const versions = names
    .map((f) => re.exec(f))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => Number(m[1]));
  return versions.length === 0 ? 1 : Math.max(...versions) + 1;
}

export interface RatifyInput {
  successCheck?: unknown;
  healingPolicy?: unknown;
  entryUrl?: string;
}

export interface RatifyResult {
  version: number;
  versionPath: string;
  activePath: string;
  recipe: Recipe;
}

// Move a proposal's file into archive/ once it reaches a terminal status
// (ratified/rejected) — kept forever for audit, just out of the directory
// listProposals()'s hot path scans by default (allProposalsForPortal still
// covers it via candidateDirs, so nothing becomes invisible).
function archiveProposalFile(portalId: string, id: string): void {
  const current = findProposalPath(portalId, id);
  if (!current) return;
  const dest = archiveDir(portalId);
  mkdirSync(dest, { recursive: true });
  const destPath = path.join(dest, `${id}.json`);
  if (current === destPath) return;
  renameSync(current, destPath);
}

// Promote a proposed draft into a live, versioned recipe. A HUMAN calls this — it
// is the ratification gate (§4.1 step 5). successCheck / healingPolicy may be
// supplied (the human tuning them from a real confirmation page); otherwise safe
// defaults keep the recipe valid.
//
// The whole read-check-write sequence runs inside a lock keyed by
// portalId/formId: nextVersion() (read) and the existsSync/write (write) are
// not atomic on their own, so two concurrent ratify calls for the same form
// could otherwise both compute version N and both pass the exists check
// before either writes. The lock serializes them; the existsSync check
// becomes a defensive fallback rather than the only guard.
export async function ratifyProposal(id: string, input: RatifyInput = {}): Promise<RatifyResult> {
  // A cheap, unlocked pre-read just to learn which formId's lock to acquire —
  // the authoritative read this decision is based on happens AGAIN once
  // inside the lock, below (a proposal fetched before acquiring the lock
  // could have been ratified by a call that ran while this one was queued).
  const initial = getProposal(id);
  return withLock(`${initial.portalId}/${initial.formId}`, () => {
    // Re-read INSIDE the lock — a proposal fetched before acquiring it could
    // have been ratified by a call that ran while this one was queued.
    const proposal = getProposal(id);
    if (proposal.status === 'ratified') throw httpError(409, `Proposal "${id}" is already ratified (v${proposal.ratifiedVersion})`);

    const dir = recipesDir(proposal.portalId);
    const version = nextVersion(dir, proposal.formId);

    const candidate: unknown = {
      portalId: proposal.portalId,
      version,
      createdBy: 'human',
      createdAt: new Date().toISOString(),
      entryUrl: input.entryUrl ?? proposal.draft.entryUrl ?? '',
      readySelector: proposal.draft.readySelector,
      steps: proposal.draft.steps,
      repeatGroups: proposal.draft.repeatGroups,
      submit: proposal.draft.submit,
      successCheck: input.successCheck ?? DEFAULT_SUCCESS_CHECK,
      healingPolicy: input.healingPolicy ?? DEFAULT_HEALING_POLICY,
    };

    const parsed = recipeSchema.safeParse(candidate);
    if (!parsed.success) {
      const problems = parsed.error.issues.map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`);
      throw httpError(422, `Ratified recipe failed validation:\n- ${problems.join('\n- ')}`);
    }
    const recipe = parsed.data;

    mkdirSync(dir, { recursive: true });
    const versionPath = path.join(dir, `${proposal.formId}.v${version}.json`);
    if (existsSync(versionPath)) throw httpError(409, `${versionPath} already exists — version files are immutable (§9.4)`);
    const activePath = path.join(dir, `${proposal.formId}.json`);
    const json = JSON.stringify(recipe, null, 2);
    atomicWriteFileSync(versionPath, json); // immutable artifact first
    atomicWriteFileSync(activePath, json); // then re-point active

    // Mark the proposal ratified (audit trail — never deleted) and move it to
    // archive/ so the active proposals/ directory doesn't accumulate terminal
    // proposals forever.
    proposal.status = 'ratified';
    proposal.ratifiedAt = recipe.createdAt;
    proposal.ratifiedVersion = version;
    atomicWriteFileSync(path.join(proposalsDir(proposal.portalId), `${id}.json`), JSON.stringify(proposal, null, 2));
    archiveProposalFile(proposal.portalId, id);

    return { version, versionPath, activePath, recipe };
  });
}

// Reject a proposal (kept for audit; never auto-deleted). Locked for
// consistency with ratify — the same proposal file must never be
// simultaneously moved by both a reject and a racing ratify.
export async function rejectProposal(id: string, reason?: string): Promise<Proposal> {
  const initial = getProposal(id);
  return withLock(`${initial.portalId}/${initial.formId}`, () => {
    const proposal = getProposal(id);
    proposal.status = 'rejected';
    const withReason = { ...proposal, rejectedReason: reason } as Proposal & { rejectedReason?: string };
    atomicWriteFileSync(path.join(proposalsDir(proposal.portalId), `${id}.json`), JSON.stringify(withReason, null, 2));
    archiveProposalFile(proposal.portalId, id);
    return proposal;
  });
}
