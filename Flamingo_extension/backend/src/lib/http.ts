// Small HTTP helpers shared by every route.

import type { Request, Response, NextFunction } from 'express';
import { log } from './logger.js';

// An error carrying an HTTP status. Throw the result of this for expected
// failures; the error handler reads .status and turns it into a JSON response.
// A plain function (not a class): it returns a real Error with a status
// attached — we never use `instanceof`, so a class would buy nothing.
export interface HttpError extends Error {
  status: number;
}

export function httpError(status: number, message: string): HttpError {
  const error = new Error(message) as HttpError;
  error.status = status;
  return error;
}

export function notFound(req: Request, res: Response): void {
  res.status(404).json({ error: `No route ${req.method} ${req.path}` });
}

// The single place any error becomes a response. Express 5 forwards both thrown
// and rejected errors from handlers here, so routes never need their own
// try/catch — they just throw an httpError.
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const status = err instanceof Error && 'status' in err ? Number(err.status) : 500;
  const message = err instanceof Error ? err.message : 'Unknown error';

  if (status >= 500) log.error(`${req.method} ${req.path} —`, message);
  res.status(status).json({ error: message });
}
