// Design-time artifact persistence — pure parts: content hashing, manifest assembly, and the
// §22 checklist print. Writers touch the real portals/ tree, so we test the pure API here.
import { describe, it, expect } from 'vitest';
import { sha256, buildManifest, printManifest, portalDir, type ArtifactRef, type ArtifactManifest } from './artifacts.js';

const ref = (file: string, seed: string): ArtifactRef => ({ file, sha256: sha256(seed) });

describe('artifacts — hashing + manifest (directive §18/§22)', () => {
  it('sha256 is stable and content-sensitive', () => {
    expect(sha256('abc')).toBe(sha256('abc'));
    expect(sha256({ a: 1 })).not.toBe(sha256({ a: 2 }));
    expect(sha256('abc')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('portalDir points under portals/<portal>', () => {
    expect(portalDir('acme').replace(/\\/g, '/')).toMatch(/portals\/acme$/);
  });

  it('buildManifest indexes only the artifacts produced, with hashes + supplied timestamp', () => {
    const m = buildManifest('acme', 'enquiry', '2026-08-06T00:00:00Z', {
      snapshot: ref('captures/enquiry.snapshot.json', 's'),
      ufm: ref('ufm/enquiry.ufm.json', 'u'),
    });
    expect(m.portal).toBe('acme');
    expect(m.form).toBe('enquiry');
    expect(m.capturedAt).toBe('2026-08-06T00:00:00Z');
    expect(m.snapshotVersion).toBe(1);
    expect(m.artifacts.snapshot?.file).toBe('captures/enquiry.snapshot.json');
    expect(m.artifacts.ufm?.sha256).toMatch(/^[0-9a-f]{64}$/);
    // not-produced stages are absent (no fake entries — directive §18)
    expect(m.artifacts.bindings).toBeUndefined();
    expect(m.artifacts.dryRunReport).toBeUndefined();
    expect(m.artifacts.recipe).toBeUndefined();
  });

  it('buildManifest is deterministic', () => {
    const a = buildManifest('p', 'f', 'T', { snapshot: ref('captures/f.snapshot.json', 's') });
    const b = buildManifest('p', 'f', 'T', { snapshot: ref('captures/f.snapshot.json', 's') });
    expect(a).toEqual(b);
  });

  it('printManifest shows ✓ for produced stages and · for missing, with short hashes', () => {
    const lines: string[] = [];
    const m = buildManifest('p', 'enquiry', 'T', { snapshot: ref('captures/enquiry.snapshot.json', 's'), ufm: ref('ufm/enquiry.ufm.json', 'u') });
    printManifest(m, (s) => lines.push(s));
    const out = lines.join('\n');
    expect(out).toMatch(/CAPTURE\s+✓/);
    expect(out).toMatch(/UFM\s+✓/);
    expect(out).toMatch(/DRY RUN\s+·/); // not produced this run
    expect(out).toMatch(/RATIFIED V1\s+·/);
  });
});
