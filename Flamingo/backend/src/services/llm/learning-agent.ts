// The swappable intelligence boundary for design-time learning. Every
// provider implements the SAME narrow contract: structured evidence in,
// a validated structured proposal out. Nothing downstream (the /map-model
// route, the recipe compiler) needs to know which implementation answered.

import { mapModel, stripFences } from './map-model.js';
import {
  AGENT_CONTRACT_SCHEMA_VERSION,
  agentBindingProposalSchema,
  type AgentLearningInput,
  type AgentProposalResult,
  type AgentBindingProposal,
  type FieldBindingProposal,
} from '../../../../shared/agent/learning-agent-contract.js';
import { modelName } from './model.js';
import { config, hasAgentStudioEndpoint } from '../../lib/config.js';
import type { UnifiedFormModel } from '../../../../shared/model/unified-form-model.js';

export interface LearningAgent {
  proposeBindings(input: AgentLearningInput): Promise<AgentProposalResult>;
}

// The one place a caller is told which intelligence provider answers a
// binding request. Agent Studio wins once its endpoint is configured; Gemini
// (the legacy map-model path) is the fallback during migration — never the
// reverse, so turning Agent Studio on is a config change, not a code change.
export function selectLearningAgent(): LearningAgent {
  return hasAgentStudioEndpoint() ? new AgentStudioLearningAgent() : new GeminiLearningAgent();
}

// Gate 2 of the deterministic validation pipeline (schema validation is gate
// 1, done by the agent implementations + re-checked by the caller; compileRecipe
// is gate 3): every fieldBinding's controlId must resolve to a REAL control in
// THIS request's own UFM — never trusted just because the shape parsed.
// UNSUPPORTED bindings carry no real control (there was nothing to bind), so
// they're exempt. Returns the offending ids, empty when everything checks out.
export function findInvalidControlReferences(proposal: AgentBindingProposal, formModel: UnifiedFormModel): string[] {
  const validIds = new Set(formModel.controls.map((c) => c.id));
  return [...new Set(proposal.fieldBindings.filter((b) => b.status !== 'UNSUPPORTED' && !validIds.has(b.controlId)).map((b) => b.controlId))];
}

// Wraps today's map-model.ts almost unchanged — the honest "legacy" baseline
// during migration to Agent Studio. Its output is upgraded to the richer
// AgentBindingProposal SHAPE, but not to its full semantics: every binding
// comes back `status:'INFERRED'` (mapModel's own prompt does narrow semantic
// binding, which is closer to "inferred" than "observed" — an exact string
// match would be OBSERVED, but this endpoint doesn't distinguish that today),
// with `evidence` limited to the bound control's own id (mapModel gives no
// richer evidence trail), and no repeat-group/ordering/success-marker
// reasoning at all — those are genuinely new capabilities Agent Studio adds,
// not something this legacy path can honestly claim to already do.
export class GeminiLearningAgent implements LearningAgent {
  async proposeBindings(input: AgentLearningInput): Promise<AgentProposalResult> {
    const controls = input.formModel.controls.map((c) => ({ id: c.id, accessibleName: c.accessibleName, widgetClass: c.widgetClass, options: c.options }));
    const result = await mapModel(controls, input.recordSchema);

    const fieldBindings: FieldBindingProposal[] = [
      ...result.mappings.map(
        (m): FieldBindingProposal => ({
          controlId: m.controlId,
          bindsTo: m.column,
          status: 'INFERRED',
          confidence: 0.75, // no per-binding confidence signal from this legacy path — a fixed, conservative estimate, never a guessed-high number
          evidence: [m.controlId],
          requiresHumanReview: false,
        }),
      ),
      ...result.unmatched.map(
        (u): FieldBindingProposal => ({
          controlId: `unmatched:${u.column}`, // no real control — never a fabricated UFM id; the compiler-facing binding list filters these out (see design-time.ts)
          bindsTo: null,
          status: 'UNSUPPORTED',
          confidence: 0,
          evidence: [`column:${u.column}`],
          reason: u.reason,
          requiresHumanReview: true,
        }),
      ),
    ];

    return {
      ok: true,
      proposal: {
        schemaVersion: AGENT_CONTRACT_SCHEMA_VERSION,
        portalId: input.portalId,
        formId: input.formId,
        fieldBindings,
        repeatGroupBindings: [],
        ordering: [],
        unresolved: result.unmatched.map((u) => ({ column: u.column, reason: u.reason })),
        warnings: ['produced by the legacy Gemini map-model path — no relationship/ordering/repeat-group reasoning, no per-binding evidence beyond the bound control id'],
        modelMeta: { provider: 'gemini', model: modelName(), promptVersion: 'map-model-v1' },
      },
    };
  }
}

// A response body conventionally used across this platform's agents to mean
// "nothing useful came back" even when the transport itself reports status:'ok'
// — per the platform's own invoking-agents contract, these must be treated as
// failures, never as a hollow "success".
const SENTINEL_EMPTY = new Set(['', '[Agent has no response]', '[timeout]', '[error]']);

const AGENT_MESSAGE_PROMPT_VERSION = 'portal-form-learning-v1';

// Everything the deployed "portal-form-learning" skill needs to read — its own
// system prompt/instructions (task framing, output-schema rules) are authored
// on the Agent Studio side, out of scope here; this only supplies the
// per-invocation evidence + a short reminder of the exact output shape, since
// `message` is the ONLY channel the agent reads (there is no separate
// structured-input field in the platform's /run contract).
function buildAgentMessage(input: AgentLearningInput): string {
  return `Bind the record columns to the captured form fields below. Return ONLY a JSON object matching the AgentBindingProposal schema (version ${AGENT_CONTRACT_SCHEMA_VERSION}): {schemaVersion, portalId, formId, fieldBindings:[{controlId, bindsTo, status: "OBSERVED"|"INFERRED"|"UNCERTAIN"|"UNSUPPORTED", confidence, evidence:[...], reason?, requiresHumanReview}], repeatGroupBindings:[], successMarker?, ordering:[], unresolved:[], warnings:[], modelMeta:{provider,model,promptVersion}}. Every controlId you reference MUST be one that appears in formModel.controls below — never invent one. No prose, no code fences.

${JSON.stringify(input)}`;
}

// The real wire call, per the platform's invoking_agents.md: POST {message,
// context} to {endpoint}/run, non-streaming (this is a one-shot proposal, no
// multi-turn memory needed — user_id/session_id are deliberately omitted).
export class AgentStudioLearningAgent implements LearningAgent {
  async proposeBindings(input: AgentLearningInput): Promise<AgentProposalResult> {
    if (!hasAgentStudioEndpoint()) {
      return { ok: false, blocked: false, error: 'Agent Studio endpoint is not configured (set AGENT_STUDIO_ENDPOINT_URL)' };
    }

    let response: Response;
    try {
      response = await fetch(`${config.agentStudio.endpointUrl}/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: buildAgentMessage(input), context: config.agentStudio.context }),
      });
    } catch (error) {
      return { ok: false, blocked: false, error: `Agent Studio request failed: ${error instanceof Error ? error.message : String(error)}` };
    }
    if (!response.ok) {
      return { ok: false, blocked: false, error: `Agent Studio returned ${response.status}: ${(await response.text()).slice(0, 400)}` };
    }

    const body = (await response.json()) as { response?: string; status?: string };
    // A guardrail firing is a normal, expected outcome — never thrown, never
    // treated as a 500. The caller decides what "the agent declined" means
    // for the operator.
    if (body.status === 'blocked') {
      return { ok: false, blocked: true, notice: body.response || 'The agent declined to answer (a guardrail was triggered).' };
    }

    // status:'ok' only means the turn ran, not that it produced anything
    // useful — per the platform's own contract, an empty/sentinel response
    // is a failure regardless of status.
    const raw = (body.response ?? '').trim();
    if (SENTINEL_EMPTY.has(raw)) {
      return { ok: false, blocked: false, error: `Agent Studio returned an empty/sentinel response: "${raw || '(empty)'}"` };
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(stripFences(raw));
    } catch {
      return { ok: false, blocked: false, error: `Agent Studio response was not valid JSON: ${raw.slice(0, 400)}` };
    }

    // A malformed or non-conforming response is a hard failure here — never
    // coerced or guessed into shape.
    const parsed = agentBindingProposalSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return {
        ok: false,
        blocked: false,
        error: `Agent Studio response failed schema validation: ${parsed.error.issues.map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`).join('; ')}`,
      };
    }
    return { ok: true, proposal: parsed.data };
  }
}
