// The per-portal folder layout, in one place. Each portal groups its files by
// type:  data/ (the team's CSVs, as-is) · fixtures/ (captured snapshots) ·
// drafts/ (learner output) · recipes/ (ratified contracts). Fixtures, drafts
// and recipes are named by formId, so one portal holds many forms.

import { fileURLToPath } from 'node:url';
import { readdirSync } from 'node:fs';
import path from 'node:path';

export const PORTALS_DIR = fileURLToPath(new URL('../../portals', import.meta.url));

export interface PortalPaths {
  portalDir: string;
  dataDir: string; // portals/<portalId>/data
  fixture: string; // portals/<portalId>/fixtures/<formId>.aria.txt
  draft: string; //   portals/<portalId>/drafts/<formId>.json
  recipe: string; //  portals/<portalId>/recipes/<formId>.json
}

export function portalPaths(portalId: string, formId: string): PortalPaths {
  const portalDir = path.join(PORTALS_DIR, portalId);
  return {
    portalDir,
    dataDir: path.join(portalDir, 'data'),
    fixture: path.join(portalDir, 'fixtures', `${formId}.aria.txt`),
    draft: path.join(portalDir, 'drafts', `${formId}.json`),
    recipe: path.join(portalDir, 'recipes', `${formId}.json`),
  };
}

// Choose which CSV in data/ to use. An explicit name (or path) wins; otherwise
// the sole .csv in data/ is used, and it's an error to guess among several.
export function resolveCsv(dataDir: string, csvArg?: string): string {
  if (csvArg) {
    return path.isAbsolute(csvArg) ? csvArg : path.join(dataDir, csvArg);
  }
  let csvs: string[];
  try {
    csvs = readdirSync(dataDir).filter((f) => f.toLowerCase().endsWith('.csv'));
  } catch {
    throw new Error(`No data folder at ${dataDir}. Put the team's CSV in there.`);
  }
  if (csvs.length === 0) throw new Error(`No .csv in ${dataDir}. Drop the team's CSV file there.`);
  if (csvs.length > 1) {
    throw new Error(`Several CSVs in ${dataDir} (${csvs.join(', ')}). Pass which one as the last argument.`);
  }
  return path.join(dataDir, csvs[0]!);
}
