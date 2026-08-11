// The Agent Studio learning boundary — input/output contract.
//
// This is the ONE seam where an AI reasons about a form. Everything on either
// side of it is deterministic: capture/exploration (G1-G3) and rule inference
// + UFM construction (G4-G5) produce the input; the recipe compiler (G6)
// validates and lowers the output. The agent itself:
//   - never sees a raw DOM node or the live page — only this structured bundle;
//   - never proposes a CSS selector or locator string — every reference is a
//     `controlId` that must already exist in the UFM handed to it;
//   - never decides success/failure of a submit — its `successMarker` field is
//     a PROPOSAL (a locator + regex to try), validated and applied by
//     deterministic code (shared/recipe/recipe.ts's own schema), never trusted
//     as a verdict.
//
// AgentLearningInput IS (almost) the existing UnifiedFormModel (G5) — this
// file does not reinvent evidence representation, it just adds the two things
// the UFM doesn't carry: the business data schema, and (for a re-learn) the
// existing recipe, so the agent can propose a delta instead of guessing fresh.

import { z } from 'zod';
import { recordSchemaSchema, type RecordField, type Recipe } from '../recipe/recipe.js';
import type { UnifiedFormModel } from '../model/unified-form-model.js';

export const AGENT_CONTRACT_SCHEMA_VERSION = '1.0';

export interface AgentLearningInput {
  schemaVersion: typeof AGENT_CONTRACT_SCHEMA_VERSION;
  portalId: string;
  formId: string;
  // The full G5 evidence bundle: controls (with presence/behavior/constrainedBy)
  // + the G4 rule set. The agent's ENTIRE view of the form.
  formModel: UnifiedFormModel;
  recordSchema: RecordField[];
  // One real row, for grounding (never a full production dataset — this is
  // one sample record, not a data export).
  sampleRecord?: Record<string, unknown>;
  // Present only when RE-learning an already-ratified form (repair/drift) —
  // lets the agent propose a DELTA against what's known to work, rather than
  // guessing fresh. Never silently overwritten by anything downstream.
  existingRecipe?: Recipe | null;
}

// --- output ------------------------------------------------------------------

// OBSERVED: the evidence directly names this binding (e.g. an exact name match).
// INFERRED: the agent reasoned to this binding from indirect evidence (semantic
//   match, a rule, a relationship) — plausible, not certain.
// UNCERTAIN: the agent could not decide between candidates, or the evidence is
//   thin — requiresHumanReview is always true here.
// UNSUPPORTED: the agent recognized the column but the target isn't drivable
//   (e.g. no matching control at all) — never silently dropped, always reported.
export const BINDING_STATUSES = ['OBSERVED', 'INFERRED', 'UNCERTAIN', 'UNSUPPORTED'] as const;
export type BindingStatus = (typeof BINDING_STATUSES)[number];

const evidenceSchema = z.array(z.string().min(1)).min(1, 'every binding must cite at least one piece of evidence — never a bare claim');

export const fieldBindingProposalSchema = z
  .object({
    controlId: z.string().min(1), // MUST be a real UFM control id — checked against the UFM separately, not just non-empty here
    bindsTo: z.string().min(1).nullable(), // the record field name, or null if no binding is proposed
    status: z.enum(BINDING_STATUSES),
    confidence: z.number().min(0).max(1),
    evidence: evidenceSchema,
    reason: z.string().min(1).optional(),
    requiresHumanReview: z.boolean(),
  })
  .strict()
  .refine((b) => b.status !== 'UNCERTAIN' || b.requiresHumanReview, { message: 'an UNCERTAIN binding must set requiresHumanReview:true' })
  .refine((b) => (b.status === 'UNCERTAIN' || b.status === 'UNSUPPORTED' ? Boolean(b.reason) : true), {
    message: 'UNCERTAIN/UNSUPPORTED bindings must explain why via `reason`',
  });
export type FieldBindingProposal = z.infer<typeof fieldBindingProposalSchema>;

export const repeatGroupBindingProposalSchema = z
  .object({
    groupId: z.string().min(1), // a UFM control id whose widgetClass is 'repeatable-group'
    collection: z.string().min(1), // the record's line-item collection field name
    optionColumn: z.string().min(1).optional(),
    rowColumn: z.string().min(1).optional(),
    fields: z.array(fieldBindingProposalSchema),
    status: z.enum(BINDING_STATUSES),
    confidence: z.number().min(0).max(1),
    evidence: evidenceSchema,
  })
  .strict();
export type RepeatGroupBindingProposal = z.infer<typeof repeatGroupBindingProposalSchema>;

export const successMarkerProposalSchema = z
  .object({
    status: z.enum(BINDING_STATUSES),
    // NEVER auto-trusted: re-validated by successCheckSchema (ReDoS guard,
    // length cap) before it can reach a recipe.
    confirmationRegexSuggestion: z.string().min(1).max(200).optional(),
    // NEVER an invented CSS/XPath string — must be one of the locator forms
    // recipe.ts's own locatorSchema already accepts; re-validated there too.
    readFromSuggestion: z.string().min(1).optional(),
    evidence: evidenceSchema,
  })
  .strict();
export type SuccessMarkerProposal = z.infer<typeof successMarkerProposalSchema>;

export const orderingSuggestionSchema = z
  .object({
    before: z.string().min(1), // controlId
    after: z.string().min(1), // controlId
    reason: z.string().min(1),
  })
  .strict();

export const agentBindingProposalSchema = z
  .object({
    schemaVersion: z.literal(AGENT_CONTRACT_SCHEMA_VERSION),
    portalId: z.string().min(1),
    formId: z.string().min(1),
    fieldBindings: z.array(fieldBindingProposalSchema),
    repeatGroupBindings: z.array(repeatGroupBindingProposalSchema).default([]),
    successMarker: successMarkerProposalSchema.optional(),
    // Fill-order hints ABOVE what the UFM's own rule-derived ordering already
    // gives the compiler — e.g. a business-logic order with no structural
    // dependency evidence. Advisory only: the compiler's own topo-sort is
    // still the deterministic authority (shared/recipe/compiler.ts).
    ordering: z.array(orderingSuggestionSchema).default([]),
    // A column or control the agent looked at and explicitly could not place —
    // never silently absent from both this list AND fieldBindings.
    unresolved: z
      .array(z.object({ controlId: z.string().min(1).optional(), column: z.string().min(1).optional(), reason: z.string().min(1) }).strict())
      .default([]),
    warnings: z.array(z.string().min(1)).default([]),
    // Provenance for audit — which provider/model actually produced this,
    // never guessed after the fact.
    modelMeta: z.object({ provider: z.string().min(1), model: z.string().min(1), promptVersion: z.string().min(1) }).strict(),
  })
  .strict();
export type AgentBindingProposal = z.infer<typeof agentBindingProposalSchema>;

// Cheap, cheap-to-check input validation (recordSchema reuses the existing
// schema rather than re-deriving it) — the formModel/existingRecipe/sampleRecord
// fields are large and already produced by trusted, tested code on this side of
// the wire (G5's buildUFM, the recipe store), so they are NOT re-validated here;
// only the parts that cross a real trust boundary (recordSchema, arriving from
// whatever data source the operator picked) are schema-checked before use.
// Every LearningAgent call resolves to one of these — never a thrown
// exception for the "blocked" case (a guardrail firing is a normal, expected
// outcome per the Agent Studio contract, not a crash) and never a bare
// `AgentBindingProposal` on its own, so a caller can never accidentally treat
// a blocked/unparseable response as if it were real bindings.
export type AgentProposalResult =
  | { ok: true; proposal: AgentBindingProposal }
  | { ok: false; blocked: true; notice: string }
  | { ok: false; blocked: false; error: string };

export const agentLearningInputEnvelopeSchema = z
  .object({
    schemaVersion: z.literal(AGENT_CONTRACT_SCHEMA_VERSION),
    portalId: z.string().min(1),
    formId: z.string().min(1),
    recordSchema: recordSchemaSchema,
  })
  .passthrough(); // formModel/sampleRecord/existingRecipe pass through untouched
