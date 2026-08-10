// An in-process async mutex, keyed by an arbitrary string. Used to serialize
// ratification (read-version, check-exists, write) for one portalId/formId at
// a time — closing the TOCTOU race where two concurrent ratify calls for the
// same form both compute the same "next version" and both pass the
// existsSync check before either writes.
//
// In-process only: this backend runs as a single Node process (§9.3), so a
// per-process Map is sufficient — it does not need to coordinate across
// multiple backend instances/machines.

const queues = new Map<string, Promise<unknown>>();

export function withLock<T>(key: string, fn: () => T | Promise<T>): Promise<T> {
  const prior = queues.get(key) ?? Promise.resolve();
  // Chain onto whatever is already queued for this key, so callers run one at
  // a time in arrival order; `.catch()` on the tail keeps one failed run from
  // permanently wedging the chain for the next caller.
  const next = prior.catch(() => undefined).then(fn);
  queues.set(
    key,
    next.catch(() => undefined),
  );
  return next;
}
