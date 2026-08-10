// Record routes (§9.3, stand-in DB). Portal- and form-scoped: the same record
// database can back many portals and forms, so both ids are part of the path.

import { Router } from 'express';
import { listRecords, getRecord } from '../services/records.js';
import { httpError } from '../lib/http.js';

export const recordsRouter = Router();

recordsRouter.get('/:portalId/:formId', async (req, res) => {
  res.json(await listRecords(req.params.portalId, req.params.formId));
});

recordsRouter.get('/:portalId/:formId/:recordId', async (req, res) => {
  const record = await getRecord(req.params.portalId, req.params.formId, req.params.recordId);
  if (!record) throw httpError(404, `No record "${req.params.recordId}" for ${req.params.portalId}/${req.params.formId}`);
  res.json(record);
});
