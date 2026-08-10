// The per-portal folder layout, in one place. Each portal groups its files by
// type:  data/ (the team's CSVs, as-is) · fixtures/ (captured snapshots) ·
// drafts/ (learner output) · recipes/ (ratified contracts). Fixtures, drafts
// and recipes are named by formId, so one portal holds many forms.

import { fileURLToPath } from 'node:url';
import { readdirSync, existsSync } from 'node:fs';
import path from 'node:path';

export const PORTALS_DIR = fileURLToPath(new URL('../../../portals', import.meta.url));

export interface PortalPaths {
  portalDir: string;
  dataDir: string; // portals/<portalId>/data
  fixture: string; // portals/<portalId>/fixtures/<formId>.aria.txt
  draft: string; //   portals/<portalId>/drafts/<formId>.json
  recipe: string; //  portals/<portalId>/recipes/<formId>.json
}

export function portalPaths(portalId: string, formId: string): PortalPaths {
  const portalDir = path.join(PORTALS_DIR, portalId);
  // A form may have its own data BUNDLE (data/<form>/: master CSV + cargo/ line-items + files/
  // upload assets). Prefer it; fall back to the flat data/ root for forms without a bundle.
  const bundleDir = path.join(portalDir, 'data', formId);
  const dataDir = existsSync(bundleDir) ? bundleDir : path.join(portalDir, 'data');
  return {
    portalDir,
    dataDir,
    fixture: path.join(portalDir, 'fixtures', `${formId}.aria.txt`),
    draft: path.join(portalDir, 'drafts', `${formId}.json`),
    recipe: path.join(portalDir, 'recipes', `${formId}.json`),
  };
}

// Choose which data file in data/ to use — a .csv OR an .xlsx (real-world
// record sources aren't always CSVs; a Chart-of-Accounts export, for one, is
// routinely handed over as an Excel workbook). An explicit name (or path)
// wins; otherwise the sole matching file across BOTH extensions is used, and
// it's an error to guess among several.
export function resolveCsv(dataDir: string, csvArg?: string): string {
  if (csvArg) {
    return path.isAbsolute(csvArg) ? csvArg : path.join(dataDir, csvArg);
  }
  let files: string[];
  try {
    files = readdirSync(dataDir).filter((f) => /\.(csv|xlsx)$/i.test(f));
  } catch {
    throw new Error(`No data folder at ${dataDir}. Put the team's CSV/Excel file in there.`);
  }
  if (files.length === 0) throw new Error(`No .csv or .xlsx file in ${dataDir}. Drop the team's data file there.`);
  if (files.length > 1) {
    throw new Error(`Several data files in ${dataDir} (${files.join(', ')}). Pass which one as the last argument.`);
  }
  return path.join(dataDir, files[0]!);
}
