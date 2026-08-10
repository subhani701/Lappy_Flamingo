// Concurrent-learn-run guard — before this, nothing in runner/src prevented two
// learn2 invocations for the same portalId/formId from racing on the same
// CDP-connected tab and last-writer-winning draft.json/model.json. Uses a real
// temp directory (not portals/) so this stays a pure, deterministic test.
import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { acquireLearnLock, isProcessAlive } from './learn-lock.js';

const dirs: string[] = [];
function scratchLock(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'learn-lock-test-'));
  dirs.push(dir);
  return path.join(dir, 'form.draft.json.lock');
}
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('acquireLearnLock', () => {
  it('acquires a free lock and creates the lock file', () => {
    const lockPath = scratchLock();
    acquireLearnLock(lockPath, 'enquiry');
    expect(existsSync(lockPath)).toBe(true);
  });

  it('rejects a second acquire for the same lock while the owning process is alive', () => {
    const lockPath = scratchLock();
    acquireLearnLock(lockPath, 'enquiry');
    // Our own pid is alive by construction — a live-owner collision.
    expect(() => acquireLearnLock(lockPath, 'enquiry')).toThrow(/already in progress/i);
  });

  it('releases cleanly, allowing a subsequent acquire', () => {
    const lockPath = scratchLock();
    const lock = acquireLearnLock(lockPath, 'enquiry');
    lock.release();
    expect(existsSync(lockPath)).toBe(false);
    expect(() => acquireLearnLock(lockPath, 'enquiry')).not.toThrow();
  });

  it('release() is idempotent (safe to call twice, e.g. explicit release + exit handler)', () => {
    const lockPath = scratchLock();
    const lock = acquireLearnLock(lockPath, 'enquiry');
    lock.release();
    expect(() => lock.release()).not.toThrow();
  });

  it('takes over a stale lock left by a pid that no longer exists', () => {
    const lockPath = scratchLock();
    // A pid essentially guaranteed not to be a live process.
    const deadPid = 999999999;
    expect(isProcessAlive(deadPid)).toBe(false);
    // Write a stale lock file directly, bypassing acquireLearnLock, to simulate
    // a crashed prior run.
    writeFileSync(lockPath, JSON.stringify({ pid: deadPid, formId: 'enquiry', startedAt: 'earlier' }));
    expect(() => acquireLearnLock(lockPath, 'enquiry')).not.toThrow();
  });
});

describe('isProcessAlive', () => {
  it('reports the current process as alive', () => {
    expect(isProcessAlive(process.pid)).toBe(true);
  });
  it('reports an implausible pid as not alive', () => {
    expect(isProcessAlive(999999999)).toBe(false);
  });
});
