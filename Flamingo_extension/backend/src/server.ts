// The backend — our own system (§9.3). The only file at the src root: it
// assembles the Express app and starts it. Everything it wires together lives
// in lib/ (plumbing), routes/ (URL → handler), and services/ (logic).

import express from 'express';
import { config, hasModelKey } from './lib/config.js';
import { log } from './lib/logger.js';
import { notFound, errorHandler } from './lib/http.js';
import { recipesRouter } from './routes/recipes.js';
import { recordsRouter } from './routes/records.js';
import { designTimeRouter } from './routes/design-time.js';
import { proposalsRouter } from './routes/proposals.js';
import { recordSchemaRouter } from './routes/record-schema.js';

const app = express();

// map-fields receives a page snapshot in the body, which can be large.
app.use(express.json({ limit: '2mb' }));

app.get('/healthz', (_req, res) => res.json({ ok: true }));

app.use('/recipes', recipesRouter);
app.use('/records', recordsRouter);
app.use('/record-schema', recordSchemaRouter);
app.use('/proposals', proposalsRouter);
app.use('/', designTimeRouter);

// Order matters: unmatched routes, then the single error handler last.
app.use(notFound);
app.use(errorHandler);

const server = app.listen(config.port, () => {
  log.info(`backend listening on http://localhost:${config.port}`);
  log.info(
    hasModelKey()
      ? `model: ${config.model.name}`
      : `model: ${config.model.name} — NO API KEY SET; AI endpoints will fail until backend/.env has GEMINI_API_KEY`,
  );
});

// Stop cleanly on Ctrl+C or a kill signal, so in-flight requests can finish.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    log.info(`${signal} received — shutting down`);
    server.close(() => process.exit(0));
  });
}
