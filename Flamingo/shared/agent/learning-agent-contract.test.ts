// The output contract is the safety-critical half of this file — it's what
// stands between "the agent said so" and "this lands in a draft recipe."
import { describe, it, expect } from 'vitest';
import { fieldBindingProposalSchema, agentBindingProposalSchema, agentLearningInputEnvelopeSchema } from './learning-agent-contract.js';

function validBinding(over: Partial<Record<string, unknown>> = {}) {
  return {
    controlId: 'getByLabel:Origin',
    bindsTo: 'origin_country',
    status: 'OBSERVED',
    confidence: 0.95,
    evidence: ['getByLabel:Origin'],
    requiresHumanReview: false,
    ...over,
  };
}

describe('fieldBindingProposalSchema', () => {
  it('accepts a well-formed OBSERVED binding', () => {
    expect(fieldBindingProposalSchema.safeParse(validBinding()).success).toBe(true);
  });

  it('rejects a binding with no evidence — never a bare claim', () => {
    const r = fieldBindingProposalSchema.safeParse(validBinding({ evidence: [] }));
    expect(r.success).toBe(false);
  });

  it('rejects a confidence outside [0,1]', () => {
    expect(fieldBindingProposalSchema.safeParse(validBinding({ confidence: 1.5 })).success).toBe(false);
    expect(fieldBindingProposalSchema.safeParse(validBinding({ confidence: -0.1 })).success).toBe(false);
  });

  it('rejects UNCERTAIN without requiresHumanReview:true', () => {
    const r = fieldBindingProposalSchema.safeParse(validBinding({ status: 'UNCERTAIN', reason: 'two candidates', requiresHumanReview: false }));
    expect(r.success).toBe(false);
  });

  it('accepts UNCERTAIN with requiresHumanReview:true and a reason', () => {
    const r = fieldBindingProposalSchema.safeParse(validBinding({ status: 'UNCERTAIN', reason: 'two candidates match', requiresHumanReview: true, bindsTo: null }));
    expect(r.success).toBe(true);
  });

  it('rejects UNSUPPORTED with no reason', () => {
    const r = fieldBindingProposalSchema.safeParse(validBinding({ status: 'UNSUPPORTED', bindsTo: null, requiresHumanReview: true }));
    expect(r.success).toBe(false);
  });

  it('rejects an unknown extra field — the agent cannot smuggle anything past this contract', () => {
    const r = fieldBindingProposalSchema.safeParse(validBinding({ suggestedSelector: '#origin' }));
    expect(r.success).toBe(false);
  });
});

describe('agentBindingProposalSchema', () => {
  const base = {
    schemaVersion: '1.0',
    portalId: 'automation-voltusfreight-net',
    formId: 'enquiry',
    fieldBindings: [validBinding()],
    modelMeta: { provider: 'gemini', model: 'gemini-3.1-flash-lite', promptVersion: 'v1' },
  };

  it('accepts a minimal well-formed proposal (defaults fill the rest)', () => {
    const r = agentBindingProposalSchema.safeParse(base);
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.repeatGroupBindings).toEqual([]);
      expect(r.data.unresolved).toEqual([]);
      expect(r.data.warnings).toEqual([]);
    }
  });

  it('rejects a mismatched schemaVersion — a future/older contract must not silently parse', () => {
    expect(agentBindingProposalSchema.safeParse({ ...base, schemaVersion: '2.0' }).success).toBe(false);
  });

  it('rejects missing modelMeta — provenance is not optional', () => {
    const { modelMeta: _drop, ...withoutMeta } = base;
    expect(agentBindingProposalSchema.safeParse(withoutMeta).success).toBe(false);
  });

  it('propagates a bad nested field binding as a top-level failure', () => {
    const r = agentBindingProposalSchema.safeParse({ ...base, fieldBindings: [validBinding({ evidence: [] })] });
    expect(r.success).toBe(false);
  });
});

describe('agentLearningInputEnvelopeSchema', () => {
  it('accepts a valid envelope and passes formModel/sampleRecord through untouched', () => {
    const input = {
      schemaVersion: '1.0',
      portalId: 'p',
      formId: 'f',
      recordSchema: [{ field: 'Origin', type: 'string' }],
      formModel: { anything: 'the UFM goes here, not re-validated at this layer' },
      sampleRecord: { Origin: 'Mumbai' },
    };
    const r = agentLearningInputEnvelopeSchema.safeParse(input);
    expect(r.success).toBe(true);
    if (r.success) {
      expect((r.data as typeof input).formModel).toEqual(input.formModel);
    }
  });

  it('rejects an empty recordSchema — recordSchemaSchema requires at least one field', () => {
    const r = agentLearningInputEnvelopeSchema.safeParse({ schemaVersion: '1.0', portalId: 'p', formId: 'f', recordSchema: [] });
    expect(r.success).toBe(false);
  });
});
