// Self-Healing API (§6) — the third plane. STUB: the route surface exists so the architecture
// is complete and wired, but the diagnose→remediate pipeline is not built yet (see
// DESIGN-COMPLIANCE.md §6 and PLAN Phase 5). It fails loud rather than pretend to heal.
//
// When built, `POST /diagnose-heal` will receive { recipeStep, snapshot, error } and return a
// candidate locator + confidence; the caller gates on idempotency + confidence (§6.1) and every
// heal becomes a PROPOSAL into the approval queue (§6.3) — never an automatic recipe mutation.

import { Router } from 'express';
import { httpError } from '../lib/http.js';
import { log } from '../lib/logger.js';

export const healingRouter = Router();

// §6.1 diagnose — NOT YET IMPLEMENTED. Returns 501 so a caller can never mistake silence for a heal.
healingRouter.post('/diagnose-heal', (_req, _res) => {
  log.info('diagnose-heal called — self-healing plane not implemented (§6, PLAN Phase 5)');
  throw httpError(501, 'Self-healing (§6) is not implemented yet. A broken locator halts for a human; nothing is auto-healed.');
});
