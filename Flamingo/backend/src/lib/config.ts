// Configuration, read from the environment once at startup and validated here,
// so the rest of the code can trust `config` and never touch process.env.

import path from 'node:path';
import { fileURLToPath } from 'node:url';

const libDir = path.dirname(fileURLToPath(import.meta.url)); // backend/src/lib
const backendRoot = path.join(libDir, '..', '..'); //           backend

export const config = {
  port: Number(process.env['PORT'] ?? 4100),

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

  // VoltusWave Agent Studio — the deployed "portal-form-learning" skill's
  // wire address, plus the `context` object every /run call must carry for
  // metering attribution (see invoking_agents.md: account_id, workspace_id,
  // control_unit_id, user_id, account_code, environment are ALL mandatory).
  // This backend has no real multi-tenant concept (it's a single internal
  // tool, not a multi-tenant SaaS surface), so these are fixed values
  // representing "the Flamingo RPA tool" as one logical account/workspace —
  // env-var sourced so they can be set correctly per deploy without a code
  // change, not because they vary per request.
  agentStudio: {
    endpointUrl: process.env['AGENT_STUDIO_ENDPOINT_URL'] ?? '',
    context: {
      account_id: process.env['AGENT_STUDIO_ACCOUNT_ID'] ?? '',
      workspace_id: process.env['AGENT_STUDIO_WORKSPACE_ID'] ?? '',
      control_unit_id: process.env['AGENT_STUDIO_CONTROL_UNIT_ID'] ?? '',
      user_id: process.env['AGENT_STUDIO_USER_ID'] ?? '',
      account_code: process.env['AGENT_STUDIO_ACCOUNT_CODE'] ?? '',
      environment: process.env['AGENT_STUDIO_ENVIRONMENT'] ?? 'development',
      metering_source: 'flamingo_portal_form_learning',
    },
  },
} as const;

export function hasModelKey(): boolean {
  return config.model.apiKey.length > 0;
}

export function hasAgentStudioEndpoint(): boolean {
  return config.agentStudio.endpointUrl.length > 0;
}
