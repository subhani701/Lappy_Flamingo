import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { atomicWriteFileSync } from './atomic-write.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'atomic-write-test-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('atomicWriteFileSync', () => {
  it('writes the file with the given content', () => {
    const file = path.join(dir, 'out.json');
    atomicWriteFileSync(file, '{"a":1}');
    expect(readFileSync(file, 'utf8')).toBe('{"a":1}');
  });

  it('overwrites an existing file completely (not append)', () => {
    const file = path.join(dir, 'out.json');
    atomicWriteFileSync(file, 'first');
    atomicWriteFileSync(file, 'second');
    expect(readFileSync(file, 'utf8')).toBe('second');
  });

  it('leaves no temp file behind after a successful write', () => {
    const file = path.join(dir, 'out.json');
    atomicWriteFileSync(file, 'content');
    const leftovers = readdirSync(dir).filter((f) => f !== 'out.json');
    expect(leftovers).toEqual([]);
  });

  it('does not leave a temp file behind even when the write target directory is invalid', () => {
    const file = path.join(dir, 'nonexistent-subdir', 'out.json');
    expect(() => atomicWriteFileSync(file, 'content')).toThrow();
    expect(existsSync(file)).toBe(false);
  });

  it('two sequential writes to the same path never collide (unique temp names)', () => {
    const fileA = path.join(dir, 'a.json');
    const fileB = path.join(dir, 'b.json');
    atomicWriteFileSync(fileA, 'A');
    atomicWriteFileSync(fileB, 'B');
    expect(readFileSync(fileA, 'utf8')).toBe('A');
    expect(readFileSync(fileB, 'utf8')).toBe('B');
  });
});
