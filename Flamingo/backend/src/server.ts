// The backend — our own system (§9.3). The only file at the src root: it
// assembles the Express app and starts it. Everything it wires together lives
// in lib/ (plumbing), routes/ (URL → handler), and services/ (logic).

import express from 'express';
import { config, hasModelKey } from './lib/config.js';
import { log } from './lib/logger.js';
import { notFound, errorHandler } from './lib/http.js';
import { recipesRouter, recordsRouter } from './routes/runtime.js';
import { designTimeRouter } from './routes/design-time.js';
import { healingRouter } from './routes/healing.js';

const app = express();

// map-fields receives a page snapshot in the body, which can be large.
app.use(express.json({ limit: '2mb' }));

app.get('/healthz', (_req, res) => res.json({ ok: true }));

// Runtime plane (deterministic, no AI): recipes + records.
app.use('/recipes', recipesRouter);
app.use('/records', recordsRouter);
// Design-time plane (map-fields) and self-healing plane (§6, stub for now).
app.use('/', designTimeRouter);
app.use('/', healingRouter);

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
