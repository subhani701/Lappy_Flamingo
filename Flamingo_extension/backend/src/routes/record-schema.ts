// Record-schema routes (§4.1) — OPTIONAL for the extension. Design-time learning
// is CSV-free by default (the form teaches its own field schema); these endpoints
// exist only for the "bind to my DB columns" mode, where the operator points the
// learner at a record schema so the recipe is keyed to real record columns.

import { Router } from 'express';
import { readRecordSchema, listRecordSchemas } from '../services/record-schema.js';
import { log } from '../lib/logger.js';

export const recordSchemaRouter = Router();

// The CSV adapters available for a portal (so the operator can pick one).
recordSchemaRouter.get('/:portalId', (req, res) => {
  res.json({ csvs: listRecordSchemas(req.params.portalId) });
});

// The record schema + one sample record. `?csv=` pins a specific adapter file.
recordSchemaRouter.get('/:portalId/:formId', (req, res) => {
  const csv = typeof req.query['csv'] === 'string' ? req.query['csv'] : undefined;
  const result = readRecordSchema(req.params.portalId, req.params.formId, csv);
  log.info(`record-schema "${req.params.portalId}/${req.params.formId}" ← ${result.csv} (${result.schema.length} fields)`);
  res.json(result);
});
