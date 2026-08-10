// Proposal routes (§4.1 step 5, §6.3) — the approval queue the unattended
// extension learner writes to, and the human ratification gate that promotes a
// proposal into a live, versioned recipe. The learner NEVER commits a live recipe
// directly; it can only enqueue here.

import { Router } from 'express';
import {
  saveProposal,
  listProposals,
  getProposal,
  ratifyProposal,
  rejectProposal,
  type ProposalStatus,
} from '../services/proposal-store.js';
import { httpError } from '../lib/http.js';
import { log } from '../lib/logger.js';

export const proposalsRouter = Router();

// The extension POSTs a freshly-learned proposal (queued for review).
proposalsRouter.post('/', (req, res) => {
  const body = (req.body ?? {}) as {
    portalId?: unknown;
    formId?: unknown;
    draft?: unknown;
    model?: unknown;
    coverage?: unknown;
    rules?: unknown;
    dryRun?: unknown;
  };
  if (typeof body.portalId !== 'string' || typeof body.formId !== 'string') {
    throw httpError(400, 'portalId and formId (strings) are required');
  }
  const proposal = saveProposal({
    portalId: body.portalId,
    formId: body.formId,
    draft: body.draft,
    model: body.model,
    coverage: body.coverage,
    rules: body.rules,
    dryRun: body.dryRun,
  });
  log.info(`proposal queued "${proposal.id}" (${proposal.draft.steps.length} steps)`);
  res.status(201).json({ ok: true, proposal });
});

// Review queue. `?status=proposed` filters.
proposalsRouter.get('/', (req, res) => {
  const status = typeof req.query['status'] === 'string' ? (req.query['status'] as ProposalStatus) : undefined;
  res.json({ proposals: listProposals(status) });
});

proposalsRouter.get('/:id', (req, res) => {
  res.json(getProposal(req.params.id));
});

// Human ratification (§4.1 step 5): compile the proposal into a live versioned
// recipe. Optional successCheck / healingPolicy / entryUrl let the human tune the
// confirmation detection from a real capture; defaults keep it schema-valid.
proposalsRouter.post('/:id/ratify', async (req, res) => {
  const body = (req.body ?? {}) as { successCheck?: unknown; healingPolicy?: unknown; entryUrl?: unknown };
  const result = await ratifyProposal(req.params.id, {
    successCheck: body.successCheck,
    healingPolicy: body.healingPolicy,
    ...(typeof body.entryUrl === 'string' ? { entryUrl: body.entryUrl } : {}),
  });
  log.info(`ratified "${req.params.id}" → v${result.version} at ${result.activePath}`);
  res.json({ ok: true, version: result.version, activePath: result.activePath, recipe: result.recipe });
});

proposalsRouter.post('/:id/reject', async (req, res) => {
  const reason = typeof (req.body as { reason?: unknown })?.reason === 'string' ? (req.body as { reason: string }).reason : undefined;
  const proposal = await rejectProposal(req.params.id, reason);
  res.json({ ok: true, proposal });
});
