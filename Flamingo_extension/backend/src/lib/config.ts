// Configuration, read from the environment once at startup and validated here,
// so the rest of the code can trust `config` and never touch process.env.

import path from 'node:path';
import { fileURLToPath } from 'node:url';

const libDir = path.dirname(fileURLToPath(import.meta.url)); // backend/src/lib
const backendRoot = path.join(libDir, '..', '..'); //           backend

export const config = {
  port: Number(process.env['PORT'] ?? 4000),

  // The per-portal data directory. Each portal groups files by type:
  //   data/ (CSVs) · fixtures/ · drafts/ · recipes/<formId>.json (§9.4).
  // Defaults to Fresh/portals.
  portalsDir: process.env['PORTALS_DIR']
    ? path.resolve(process.env['PORTALS_DIR'])
    : path.join(backendRoot, '..', 'portals'),

  // The one place a model provider is named. §10.1 specifies Claude; we use
  // Gemini for now. Swapping providers is a change to services/model.ts plus
  // these values.
  model: {
    name: process.env['GEMINI_MODEL'] ?? 'gemini-3.1-flash-lite',
    apiKey: process.env['GEMINI_API_KEY'] ?? '',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/models',
  },

  // Proposals are never deleted (audit trail), but every re-learn iteration
  // used to leave a full proposal file behind forever — real portals have
  // accumulated 40+ files per form this way. Keep only the newest K
  // still-`proposed` proposals per portalId/formId in the active directory;
  // older ones move to a `superseded/` subdirectory (never deleted).
  retentionKeepProposalsPerForm: Number(process.env['RETENTION_KEEP_PROPOSALS_PER_FORM'] ?? 5),
} as const;

export function hasModelKey(): boolean {
  return config.model.apiKey.length > 0;
}
