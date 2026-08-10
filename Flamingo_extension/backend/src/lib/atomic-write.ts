// Atomic file writes. Plain `writeFileSync` can leave a torn (partially
// written) file behind if the process dies mid-write, and gives a concurrent
// reader no guarantee it never observes a half-written JSON blob. Writing to a
// temp file in the SAME directory, then renaming it into place, avoids both:
// a rename within one filesystem/volume is atomic on POSIX and on NTFS, so a
// reader only ever sees the old complete file or the new complete file, never
// something in between.

import { writeFileSync, renameSync, unlinkSync } from 'node:fs';
import path from 'node:path';

let counter = 0;

export function atomicWriteFileSync(filePath: string, data: string): void {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath);
  // pid + an in-process counter: unique even if this function is called twice
  // in the same millisecond, without pulling in a UUID dependency for it.
  const tmpPath = path.join(dir, `.${base}.${process.pid}.${counter++}.tmp`);
  try {
    writeFileSync(tmpPath, data, 'utf8');
    renameSync(tmpPath, filePath);
  } catch (error) {
    try {
      unlinkSync(tmpPath);
    } catch {
      /* best-effort cleanup — the write itself already failed */
    }
    throw error;
  }
}
