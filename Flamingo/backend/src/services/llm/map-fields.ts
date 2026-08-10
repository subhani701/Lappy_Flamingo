// map-fields — the learner's core (§4.1 step 3, §9.3).
//
// Given a page (as an accessibility snapshot) and the record schema, ask the
// model which field binds to which record property, and return a validated
// DRAFT recipe.
//
// The record schema is an INPUT, passed in by the caller (derived from the
// actual data source — e.g. a CSV header). Nothing here is portal-specific:
// the learner works for any portal whose records are described this way, which
// is exactly §4.1 — "Claude is given the snapshot plus our DB record schema".
//
// The model proposes only what it can OBSERVE (fields, actions, locators,
// submit, ready-check). It does NOT propose successCheck, healingPolicy, or
// provenance. Its output passes the never-trust-the-LLM gate before returning.

import { askModel } from './model.js';
import { httpError } from '../../lib/http.js';
import { validateDraftRecipe, validateBindings, validateSubmitCandidate } from '../validation/validate.js';
import type { DraftRecipe, RecordField } from '../../../../shared/recipe/recipe.js';

function buildPrompt(snapshot: string, portalId: string, recordSchema: RecordField[]): string {
  const fields = recordSchema
    .map((f) => {
      const description = f.description ? `: ${f.description}` : '';
      const sample = f.sample ? ` (e.g. "${f.sample}")` : '';
      return `  - ${f.field} (${f.type})${description}${sample}`;
    })
    .join('\n');

  return `You convert a web form into a "draft recipe" — the mapping between the
form's fields and our record fields. You do NOT fill anything and you do NOT
invent behaviour; you only report what you observe on the page. A human reviews
your output before it is ever used.

## Our record has these fields. A step's "bindsTo" MUST be one of these EXACT names:
${fields}

## The form, as an accessibility tree. Each line is a control: its role, its
## VISIBLE LABEL in quotes, and — when they differ — the accessible name in
## parentheses. The form ends with a list of the buttons it contains.
${snapshot}

## Output a JSON object with EXACTLY these keys and nothing else:
{
  "portalId": "${portalId}",
  "entryUrl": "",
  "readySelector": "getByRole:heading[name=<the form's title>]",
  "steps": [
    {
      "id": "short-kebab-id",
      "bindsTo": "one of the record field names above",
      "locator": { "primary": "getByLabel:The Visible Label", "fallbacks": [] },
      "action": "fill | select | combobox | check | click",
      "idempotent": true
    }
  ],
  "submit": {
    "locator": { "primary": "getByRole:button[name=\\"<exact candidate name>\\"]" },
    "idempotent": false
  }
}

## Rules:
- "readySelector" MUST be resolvable in a real browser: use
  "getByRole:heading[name=<title>]" or a plain CSS selector. NEVER use
  ":has-text()" — that is a Playwright pseudo-selector, not valid CSS.
- One step per fillable field; map each to the best-matching record field by meaning.
- Bind by the VISIBLE LABEL (the quoted text), not the accessible name. The
  accessible name in parentheses is a shared placeholder or current value — it
  does not identify the field.
- "primary" uses the visible label: "getByLabel:<exact visible label>".
- action: "fill" for text/number boxes and textareas; "select" for a native
  dropdown with a fixed built-in option list; "combobox" for a search /
  autocomplete field (placeholder like "Select a…" or "Search…") that fetches
  options as you type and needs one clicked to commit; "check" for checkboxes;
  "click" for a button/toggle that must be pressed to reveal or add fields (NOT
  the submit button).
- A "click" step has NO bindsTo. Every other action MUST have a bindsTo.
- SUBMIT: choose the one button from the "Submit candidates" list that submits
  the enquiry. Set "submit.locator.primary" to
  'getByRole:button[name="<that exact candidate name>"]'. It MUST be exactly one
  of the listed candidates — never invent a button and never use a nav/logo
  button. "idempotent" MUST be false. Never put submit in the steps list.
- If a form field has no matching record field, omit it.
- Do NOT include "required", "inputTier", "strategy", or "verify" — those are
  interaction/business decisions you cannot observe from the page. We set them.
- Do NOT include successCheck, healingPolicy, version, or createdBy — those are
  not yours to decide.
- Output ONLY the JSON object.`;
}

// Draft a recipe from a page snapshot + record schema, then run it through both
// validators. Throws with the model's raw output on any failure.
export async function mapFields(
  snapshot: string,
  portalId: string,
  recordSchema: RecordField[],
  submitCandidates: string[] = [],
): Promise<DraftRecipe> {
  const raw = await askModel(buildPrompt(snapshot, portalId, recordSchema), { json: true });

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripFences(raw));
  } catch {
    throw httpError(502, `Model did not return valid JSON. Raw output:\n${raw.slice(0, 800)}`);
  }

  // Stamp the fields the model cannot observe (like `required`): a combobox is a
  // synthetic widget, so we record at LEARN time that it needs trusted input
  // (inputTier "cdp") and how to verify it committed. Production runs this
  // decision unchanged — no runtime escalation. Done BEFORE validation so the
  // strict combobox contract is satisfied.
  stampLearnTimeFields(parsed);

  // Gate 1 — structural (Zod).
  const structural = validateDraftRecipe(parsed);
  if (!structural.ok) {
    throw httpError(502, `Draft failed structural validation:\n- ${structural.problems.join('\n- ')}\n\nRaw:\n${raw.slice(0, 800)}`);
  }
  const draft: DraftRecipe = structural.draft;

  // Gate 2 — semantic: every binding points at a field in the supplied schema.
  const fieldNames = new Set(recordSchema.map((f) => f.field));
  const bindingProblems = validateBindings(draft, fieldNames);
  if (bindingProblems.length > 0) {
    throw httpError(502, `Draft failed binding validation:\n- ${bindingProblems.join('\n- ')}`);
  }

  // Gate 3 — submit: the model must have chosen a real button, not invented one.
  const submitProblems = validateSubmitCandidate(draft, submitCandidates);
  if (submitProblems.length > 0) {
    throw httpError(502, `Draft failed submit validation:\n- ${submitProblems.join('\n- ')}`);
  }

  return draft;
}

// Stamp fields the model cannot observe. `required` defaults true (§4.1 lists
// only bindings/action/idempotency as the model's job). A `combobox` is a
// synthetic widget: it needs trusted input and a verify contract, decided here
// at learn time so production runs it unchanged.
function stampLearnTimeFields(parsed: unknown): void {
  const steps = (parsed as { steps?: unknown }).steps;
  if (!Array.isArray(steps)) return;
  for (const step of steps as Array<Record<string, unknown>>) {
    if (step.required === undefined) step.required = true;
    if (step.action === 'combobox') {
      // Optimistic at learn time; the tier is MEASURED by the dry-run. Stamping
      // 'cdp' asserted every combobox is isTrusted-gated — a human bumps it at
      // ratification only if a widget genuinely rejects synthetic events. The
      // `=== undefined` guard also stops it overwriting a tier already set.
      if (step.inputTier === undefined) step.inputTier = 'native';
      if (step.strategy === undefined) step.strategy = 'combobox-type-pick';
      if (step.verify === undefined) step.verify = { readBack: 'value', match: 'contains' };
    }
  }
}

// Models sometimes still wrap JSON in ```json ... ``` fences. Strip them.
function stripFences(text: string): string {
  return text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
}
