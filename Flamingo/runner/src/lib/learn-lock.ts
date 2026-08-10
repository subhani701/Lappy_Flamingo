// A simple, file-based lock preventing two concurrent learner runs (learn2.ts)
// from racing on the same portalId/formId. Before this, nothing in runner/src
// guarded against it at all: two invocations for the same target would both
// grab the same CDP-connected tab and last-writer-win draft.json/model.json.
//
// Deliberately a plain lockfile, not a real mutex — this tool runs as a
// one-shot CLI invocation, never multiple workers in the same process, so
// exclusive file creation (`wx`) is enough: it is atomic at the OS level,
// which is the only property that actually matters here.

import { writeFileSync, readFileSync, unlinkSync, mkdirSync } from 'node:fs';
import path from 'node:path';

interface LockInfo {
  pid: number;
  formId: string;
  startedAt: string;
}

export function isProcessAlive(pid: number): boolean {
  try {
    // Signal 0 sends nothing — it only tests whether the process exists and
    // is signalable, the standard Node idiom for a liveness check.
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export interface LearnLock {
  release(): void;
}

function readLock(lockPath: string): LockInfo | null {
  try {
    return JSON.parse(readFileSync(lockPath, 'utf8')) as LockInfo;
  } catch {
    return null;
  }
}

// Throws with a clear, actionable message if another live process holds the
// lock. A lock left behind by a process that no longer exists (a crash, a
// killed run) is treated as stale and silently taken over — never a
// permanent block requiring manual cleanup.
export function acquireLearnLock(lockPath: string, formId: string): LearnLock {
  mkdirSync(path.dirname(lockPath), { recursive: true });
  const info: LockInfo = { pid: process.pid, formId, startedAt: new Date().toISOString() };
  try {
    writeFileSync(lockPath, JSON.stringify(info), { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const existing = readLock(lockPath);
    if (existing && isProcessAlive(existing.pid)) {
      throw new Error(
        `Another learn run is already in progress for "${existing.formId}" (pid ${existing.pid}, started ${existing.startedAt}). ` +
          `Wait for it to finish, or delete ${lockPath} if that process crashed without cleaning up.`,
      );
    }
    // Stale lock — the owning process is gone. Take over.
    writeFileSync(lockPath, JSON.stringify(info));
  }
  let released = false;
  const release = (): void => {
    if (released) return;
    released = true;
    try {
      const current = readLock(lockPath);
      if (current?.pid === process.pid) unlinkSync(lockPath);
    } catch {
      /* best-effort — a leftover lock is recovered next run via the stale-pid check above */
    }
  };
  process.once('exit', release);
  return { release };
}
