// GeminiLearningAgent — the "legacy" LearningAgent implementation, wrapping
// map-model.ts's existing narrow LLM boundary. Mocks the actual model call
// (model.ts's askModel) so this never makes a real network request.
//
// AgentStudioLearningAgent — the real /run wire call. Mocks global.fetch and
// backend/src/lib/config.js's agentStudio block (env-var-sourced, so it's
// easier to fake the module than to juggle process.env before static imports
// evaluate) so this never makes a real request either.
import { describe, it, expect, vi } from 'vitest';
import { GeminiLearningAgent, AgentStudioLearningAgent, findInvalidControlReferences } from './learning-agent.js';
import type { UnifiedFormModel } from '../../../../shared/model/unified-form-model.js';
import { agentBindingProposalSchema, AGENT_CONTRACT_SCHEMA_VERSION, type AgentLearningInput, type AgentBindingProposal } from '../../../../shared/agent/learning-agent-contract.js';

vi.mock('./model.js', () => ({
  askModel: vi.fn().mockResolvedValue(
    JSON.stringify({
      mappings: [{ column: 'Origin_Country', controlId: 'getByLabel:Origin' }],
      unmatched: [{ column: 'Zoho_Account_ID', reason: 'no matching control in the captured state' }],
    }),
  ),
  modelName: () => 'gemini-3.1-flash-lite',
}));

vi.mock('../../lib/config.js', () => ({
  config: { agentStudio: { endpointUrl: 'http://agent-studio.internal/portal-form-learning', context: { account_id: 'a', workspace_id: 'w', control_unit_id: 'c', user_id: 'u', account_code: 'STARCEM', environment: 'test' } } },
  hasAgentStudioEndpoint: () => true,
}));

function fakeInput(): AgentLearningInput {
  return {
    schemaVersion: AGENT_CONTRACT_SCHEMA_VERSION,
    portalId: 'automation-voltusfreight-net',
    formId: 'enquiry',
    recordSchema: [
      { field: 'Origin_Country', type: 'string' },
      { field: 'Zoho_Account_ID', type: 'string' },
    ],
    formModel: {
      schemaVersion: '1.0',
      portalId: 'automation-voltusfreight-net',
      formId: 'enquiry',
      entry: { steps: [] },
      controls: [{ id: 'getByLabel:Origin', locator: 'getByLabel:Origin', widgetClass: 'text', accessibleName: 'Origin', required: true, presence: { kind: 'always' }, behavior: {}, constrainedBy: [], observations: 1 }],
      rules: [],
    },
  };
}

describe('GeminiLearningAgent.proposeBindings', () => {
  it('produces a schema-valid AgentBindingProposal from the legacy mapModel output', async () => {
    const agent = new GeminiLearningAgent();
    const result = await agent.proposeBindings(fakeInput());
    expect(result.ok).toBe(true);
    const parsed = agentBindingProposalSchema.safeParse(result.ok ? result.proposal : null);
    expect(parsed.success).toBe(true);
  });

  it('maps a real binding to status INFERRED with the control id as evidence', async () => {
    const agent = new GeminiLearningAgent();
    const result = await agent.proposeBindings(fakeInput());
    if (!result.ok) throw new Error('expected ok:true');
    const bound = result.proposal.fieldBindings.find((b) => b.bindsTo === 'Origin_Country');
    expect(bound).toMatchObject({ controlId: 'getByLabel:Origin', status: 'INFERRED', requiresHumanReview: false });
    expect(bound?.evidence).toContain('getByLabel:Origin');
  });

  it('maps an unmatched column to an UNSUPPORTED binding requiring human review, never silently dropped', async () => {
    const agent = new GeminiLearningAgent();
    const result = await agent.proposeBindings(fakeInput());
    if (!result.ok) throw new Error('expected ok:true');
    const unmatched = result.proposal.fieldBindings.find((b) => b.reason === 'no matching control in the captured state');
    expect(unmatched).toMatchObject({ status: 'UNSUPPORTED', bindsTo: null, requiresHumanReview: true });
    expect(result.proposal.unresolved).toContainEqual({ column: 'Zoho_Account_ID', reason: 'no matching control in the captured state' });
  });

  it('records real provenance (provider/model), never a guessed value', async () => {
    const agent = new GeminiLearningAgent();
    const result = await agent.proposeBindings(fakeInput());
    if (!result.ok) throw new Error('expected ok:true');
    expect(result.proposal.modelMeta).toEqual({ provider: 'gemini', model: 'gemini-3.1-flash-lite', promptVersion: 'map-model-v1' });
  });

  it('carries an explicit warning that this is the legacy path with reduced reasoning', async () => {
    const agent = new GeminiLearningAgent();
    const result = await agent.proposeBindings(fakeInput());
    if (!result.ok) throw new Error('expected ok:true');
    expect(result.proposal.warnings.length).toBeGreaterThan(0);
  });
});

function validProposal() {
  return {
    schemaVersion: AGENT_CONTRACT_SCHEMA_VERSION,
    portalId: 'automation-voltusfreight-net',
    formId: 'enquiry',
    fieldBindings: [{ controlId: 'getByLabel:Origin', bindsTo: 'Origin_Country', status: 'OBSERVED', confidence: 0.9, evidence: ['getByLabel:Origin'], requiresHumanReview: false }],
    repeatGroupBindings: [],
    ordering: [],
    unresolved: [],
    warnings: [],
    modelMeta: { provider: 'agent-studio', model: 'portal-form-learning', promptVersion: 'portal-form-learning-v1' },
  };
}

describe('AgentStudioLearningAgent.proposeBindings — the real /run wire contract', () => {
  it('posts to {endpoint}/run and returns a validated proposal on a normal ok response', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ response: JSON.stringify(validProposal()), status: 'ok' }) });
    vi.stubGlobal('fetch', fetchMock);
    const agent = new AgentStudioLearningAgent();
    const result = await agent.proposeBindings(fakeInput());
    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith('http://agent-studio.internal/portal-form-learning/run', expect.objectContaining({ method: 'POST' }));
    if (result.ok) expect(agentBindingProposalSchema.safeParse(result.proposal).success).toBe(true);
    vi.unstubAllGlobals();
  });

  it('never sends user_id/session_id — this is a one-shot call, not multi-turn chat', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ response: JSON.stringify(validProposal()), status: 'ok' }) });
    vi.stubGlobal('fetch', fetchMock);
    await new AgentStudioLearningAgent().proposeBindings(fakeInput());
    const body = JSON.parse(fetchMock.mock.calls[0]![1].body as string) as Record<string, unknown>;
    expect(body['user_id']).toBeUndefined();
    expect(body['session_id']).toBeUndefined();
    expect(body['context']).toBeDefined();
    vi.unstubAllGlobals();
  });

  it('treats status:"blocked" as a distinct, non-thrown outcome', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ response: 'This request was blocked by a content guardrail.', status: 'blocked' }) }));
    const result = await new AgentStudioLearningAgent().proposeBindings(fakeInput());
    expect(result).toMatchObject({ ok: false, blocked: true });
    vi.unstubAllGlobals();
  });

  it('treats an empty response as failure even when status is "ok"', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ response: '', status: 'ok' }) }));
    const result = await new AgentStudioLearningAgent().proposeBindings(fakeInput());
    expect(result).toMatchObject({ ok: false, blocked: false });
    vi.unstubAllGlobals();
  });

  it('treats the "[Agent has no response]" sentinel as failure even when status is "ok"', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ response: '[Agent has no response]', status: 'ok' }) }));
    const result = await new AgentStudioLearningAgent().proposeBindings(fakeInput());
    expect(result).toMatchObject({ ok: false, blocked: false });
    vi.unstubAllGlobals();
  });

  it('parses a fenced ```json response body', async () => {
    const fenced = '```json\n' + JSON.stringify(validProposal()) + '\n```';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ response: fenced, status: 'ok' }) }));
    const result = await new AgentStudioLearningAgent().proposeBindings(fakeInput());
    expect(result.ok).toBe(true);
    vi.unstubAllGlobals();
  });

  it('is a hard failure — never coerced — when the response is valid JSON but fails schema validation', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ response: JSON.stringify({ not: 'a proposal' }), status: 'ok' }) }));
    const result = await new AgentStudioLearningAgent().proposeBindings(fakeInput());
    expect(result).toMatchObject({ ok: false, blocked: false });
    vi.unstubAllGlobals();
  });

  it('is a hard failure when the response is not JSON at all', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ response: 'sure, here is your answer in prose', status: 'ok' }) }));
    const result = await new AgentStudioLearningAgent().proposeBindings(fakeInput());
    expect(result).toMatchObject({ ok: false, blocked: false });
    vi.unstubAllGlobals();
  });

  it('reports a non-2xx HTTP response as a distinct failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503, text: async () => 'Service Unavailable' }));
    const result = await new AgentStudioLearningAgent().proposeBindings(fakeInput());
    expect(result).toMatchObject({ ok: false, blocked: false });
    vi.unstubAllGlobals();
  });
});

// The route's second deterministic gate (schema validation is the first,
// compileRecipe the third) — the agent can never claim a binding against a
// control that doesn't exist in the UFM it was actually given.
describe('findInvalidControlReferences', () => {
  const formModel = {
    controls: [{ id: 'getByLabel:Origin' }, { id: 'getByLabel:POD' }],
  } as UnifiedFormModel;

  const proposalWith = (fieldBindings: AgentBindingProposal['fieldBindings']): AgentBindingProposal =>
    ({ fieldBindings }) as AgentBindingProposal;
  const binding = (over: Partial<AgentBindingProposal['fieldBindings'][number]>): AgentBindingProposal['fieldBindings'][number] =>
    ({ controlId: 'x', bindsTo: 'a', status: 'OBSERVED', confidence: 1, evidence: ['x'], requiresHumanReview: false, ...over }) as AgentBindingProposal['fieldBindings'][number];

  it('returns nothing when every binding references a real control', () => {
    const proposal = proposalWith([binding({ controlId: 'getByLabel:Origin' }), binding({ controlId: 'getByLabel:POD', status: 'INFERRED' })]);
    expect(findInvalidControlReferences(proposal, formModel)).toEqual([]);
  });

  it('flags a controlId that is not in the UFM — the exact "invented control" case this exists to catch', () => {
    const proposal = proposalWith([binding({ controlId: 'getByLabel:Invented' })]);
    expect(findInvalidControlReferences(proposal, formModel)).toEqual(['getByLabel:Invented']);
  });

  it('exempts UNSUPPORTED bindings — they carry a synthetic marker, never a real control, by design', () => {
    const proposal = proposalWith([binding({ controlId: 'unmatched:Some_Column', bindsTo: null, status: 'UNSUPPORTED', confidence: 0, reason: 'no control', requiresHumanReview: true })]);
    expect(findInvalidControlReferences(proposal, formModel)).toEqual([]);
  });

  it('deduplicates a repeated bad reference', () => {
    const proposal = proposalWith([binding({ controlId: 'getByLabel:Bad' }), binding({ controlId: 'getByLabel:Bad', status: 'INFERRED' })]);
    expect(findInvalidControlReferences(proposal, formModel)).toEqual(['getByLabel:Bad']);
  });
});
