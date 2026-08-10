// Design-time artifact persistence (RPA-Design.docx §4/§9.4; docs/DESIGN-TIME-PIPELINE.md; directive §18/§22).
//
// Writes the canonical design-time deliverables to the per-portal tree the directive specifies:
//   captures/  graphs/  contracts/  ufm/  bindings/  drafts/  reports/  recipes/<form>/
// The snapshot is IMMUTABLE EVIDENCE; everything else is derived from it, so if classification
// improves we re-derive without recapturing. Every persisted artifact is content-hashed (sha256)
// so the manifest is reproducible/traceable. Pure path + JSON writing (no CDP, no network); the
// live pipeline calls it. NEVER writes fabricated data — callers pass real pipeline output.

import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { PORTALS_DIR } from './portal-paths.js';

export interface ArtifactRef {
  file: string; // repo-relative-to-portal path, e.g. "captures/enquiry.snapshot.json"
  sha256: string;
}
export interface ArtifactManifest {
  portal: string;
  form: string;
  capturedAt: string; // ISO; supplied by the caller (kept pure/testable — never reads a clock)
  snapshotVersion: number;
  artifacts: Partial<Record<'snapshot' | 'widgetGraph' | 'stateGraph' | 'dependencyGraph' | 'ufm' | 'bindings' | 'recipeDraft' | 'dryRunReport' | 'recipe', ArtifactRef>>;
  contracts?: ArtifactRef[]; // the reusable widget-contract library produced this run
}

export function portalDir(portalId: string): string {
  return path.join(PORTALS_DIR, portalId);
}
export function sha256(data: unknown): string {
  return createHash('sha256').update(typeof data === 'string' ? data : JSON.stringify(data)).digest('hex');
}
// Write JSON under portals/<portal>/<subdir>/<name>; return {file (portal-relative), sha256}.
function write(portalId: string, subdir: string, name: string, data: unknown): ArtifactRef {
  const dir = path.join(portalDir(portalId), subdir);
  mkdirSync(dir, { recursive: true });
  const body = JSON.stringify(data, null, 2);
  writeFileSync(path.join(dir, name), body);
  return { file: path.join(subdir, name), sha256: sha256(body) };
}

// --- canonical writers (directive §18) -------------------------------------
export const writeCapture = (p: string, f: string, snapshot: unknown): ArtifactRef => write(p, 'captures', `${f}.snapshot.json`, snapshot);
export const writeWidgetGraph = (p: string, f: string, g: unknown): ArtifactRef => write(p, 'graphs', `${f}.widget.json`, g);
export const writeStateGraph = (p: string, f: string, g: unknown): ArtifactRef => write(p, 'graphs', `${f}.state.json`, g);
export const writeDependencyGraph = (p: string, f: string, g: unknown): ArtifactRef => write(p, 'graphs', `${f}.dependency.json`, g);
export const writeUFM = (p: string, f: string, ufm: unknown): ArtifactRef => write(p, 'ufm', `${f}.ufm.json`, ufm);
export const writeBindings = (p: string, f: string, b: unknown): ArtifactRef => write(p, 'bindings', `${f}.bindings.json`, b);
export const writeDryRunReport = (p: string, f: string, r: unknown): ArtifactRef => write(p, 'reports', `${f}.dryrun.json`, r);
export const writeContract = (p: string, family: string, c: unknown): ArtifactRef => write(p, 'contracts', `${family}.contract.json`, c);
export const writeManifest = (p: string, f: string, m: ArtifactManifest): ArtifactRef => write(p, 'captures', `${f}.manifest.json`, m);

// Build the manifest from whichever artifacts were produced this run (each an ArtifactRef or
// undefined). Deterministic given its inputs; timestamp supplied, never read from a clock.
export function buildManifest(
  portal: string,
  form: string,
  capturedAt: string,
  refs: ArtifactManifest['artifacts'],
  opts: { snapshotVersion?: number; contracts?: ArtifactRef[] } = {},
): ArtifactManifest {
  const artifacts: ArtifactManifest['artifacts'] = {};
  for (const [k, v] of Object.entries(refs)) if (v) artifacts[k as keyof ArtifactManifest['artifacts']] = v;
  return {
    portal,
    form,
    capturedAt,
    snapshotVersion: opts.snapshotVersion ?? 1,
    artifacts,
    ...(opts.contracts && opts.contracts.length ? { contracts: opts.contracts } : {}),
  };
}

// The §22 final manifest checklist. Prints each canonical stage ✓/· with its short hash, so a
// human sees exactly which real artifacts this run produced (and which are still missing).
export function printManifest(m: ArtifactManifest, log: (s: string) => void = console.log): void {
  const rows: Array<[string, keyof ArtifactManifest['artifacts']]> = [
    ['CAPTURE', 'snapshot'], ['WIDGET GRAPH', 'widgetGraph'], ['STATE GRAPH', 'stateGraph'],
    ['DEPENDENCIES', 'dependencyGraph'], ['UFM', 'ufm'], ['BINDINGS', 'bindings'],
    ['RECIPE DRAFT', 'recipeDraft'], ['DRY RUN', 'dryRunReport'], ['RATIFIED V1', 'recipe'],
  ];
  log('\nARTIFACT MANIFEST — ' + `${m.portal}/${m.form} @ ${m.capturedAt}`);
  for (const [label, key] of rows) {
    const ref = m.artifacts[key];
    log(`  ${label.padEnd(14)} ${ref ? `✓  ${ref.file}  (${ref.sha256.slice(0, 12)})` : '·  (not produced this run)'}`);
  }
  const contractsN = m.contracts?.length ?? 0;
  log(`  CONTRACTS      ${contractsN ? `✓  ${contractsN} in contracts/` : '·  (none)'}`);
}
