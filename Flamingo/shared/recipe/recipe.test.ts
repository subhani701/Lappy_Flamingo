import { describe, it, expect } from 'vitest';
import { draftRecipeSchema, recipeSchema } from './recipe.js';

// A minimal valid draft, cloned per test so mutations don't leak.
function validDraft() {
  return {
    portalId: 'acme',
    entryUrl: '',
    readySelector: 'css:form#enquiry',
    steps: [
      { id: 'pol', bindsTo: 'POL', locator: { primary: 'getByLabel:POL', fallbacks: [] }, action: 'fill', idempotent: true },
      { id: 'pod', bindsTo: 'POD', locator: { primary: 'getByLabel:POD', fallbacks: [] }, action: 'fill', idempotent: true },
    ],
    submit: { locator: { primary: 'getByRole:button[name=Submit]', fallbacks: [] }, idempotent: false },
  };
}

function issues(input: unknown): string[] {
  const r = draftRecipeSchema.safeParse(input);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
}

describe('draft recipe — structural validity', () => {
  it('accepts a well-formed draft', () => {
    expect(draftRecipeSchema.safeParse(validDraft()).success).toBe(true);
  });

  it('defaults required to true when omitted', () => {
    const parsed = draftRecipeSchema.parse(validDraft());
    expect(parsed.steps.every((s) => s.required === true)).toBe(true);
  });
});

describe('duplicate-locator rule (the POL/POD collision)', () => {
  it('rejects two steps with the same primary locator', () => {
    const d = validDraft();
    d.steps[1]!.locator.primary = 'getByLabel:POL'; // same as step 0
    expect(issues(d).join('\n')).toMatch(/duplicate locator/);
  });
});

describe('action / bindsTo consistency', () => {
  it('rejects a fill step with no bindsTo', () => {
    const d = validDraft();
    delete (d.steps[0] as { bindsTo?: string }).bindsTo;
    expect(issues(d).join('\n')).toMatch(/must have a bindsTo/);
  });

  it('accepts a click step with no bindsTo', () => {
    const d = validDraft();
    d.steps.push({ id: 'add-row', locator: { primary: 'getByRole:button[name=Add]', fallbacks: [] }, action: 'click', idempotent: false } as never);
    expect(draftRecipeSchema.safeParse(d).success).toBe(true);
  });

  it('rejects a click step that carries a bindsTo', () => {
    const d = validDraft();
    d.steps.push({ id: 'add-row', bindsTo: 'POL2', locator: { primary: 'getByRole:button[name=Add]', fallbacks: [] }, action: 'click', idempotent: false } as never);
    expect(issues(d).join('\n')).toMatch(/must not have a bindsTo/);
  });
});

describe('combobox contract (§3b — trusted input + verify)', () => {
  function comboStep(extra: Record<string, unknown>) {
    const d = validDraft();
    d.steps.push({
      id: 'country',
      bindsTo: 'POL',
      locator: { primary: 'getByLabel:Country', fallbacks: [] },
      action: 'combobox',
      idempotent: true,
      ...extra,
    } as never);
    return d;
  }

  it('rejects a combobox with no verify', () => {
    expect(issues(comboStep({ inputTier: 'cdp' })).join('\n')).toMatch(/must declare a verify/);
  });

  // The tier is measured per widget (some comboboxes accept synthetic events),
  // so any declared tier is valid — only `verify` is mandatory, because a typed
  // query is never a selection regardless of how the keystrokes were produced.
  it('accepts a combobox on the synthetic tier when it declares verify', () => {
    const d = comboStep({ inputTier: 'native', verify: { readBack: 'value', match: 'contains' } });
    expect(draftRecipeSchema.safeParse(d).success).toBe(true);
  });

  it('accepts a combobox with cdp + verify', () => {
    const d = comboStep({ inputTier: 'cdp', verify: { readBack: 'value', match: 'contains' } });
    expect(draftRecipeSchema.safeParse(d).success).toBe(true);
  });
});

describe('submit safety (§3.3) — enforced by the type', () => {
  it('rejects a submit claiming idempotent:true', () => {
    // Needs the full recipe schema (draft omits successCheck/healingPolicy).
    const recipe = {
      portalId: 'acme',
      version: 1,
      createdBy: 'human',
      createdAt: '2026-07-24T00:00:00Z',
      entryUrl: '',
      readySelector: 'css:form',
      steps: validDraft().steps,
      submit: { locator: { primary: 'getByRole:button[name=Submit]', fallbacks: [] }, idempotent: true },
      successCheck: { confirmationRegex: '^.+$', readFrom: 'css:.ok', mustContainText: [], errorMarkers: [] },
      healingPolicy: { autoHealActions: ['fill'], neverAutoHeal: ['submit'], minConfidence: 0.8, retryBudget: 2 },
    };
    expect(recipeSchema.safeParse(recipe).success).toBe(false);
  });
});

// The confirmationRegex is operator/LLM-suppliable and later runs against
// live page text (check-success.ts) — untrusted input reaching a regex
// engine. A ReDoS pattern here would hang the run-time monitor, not just a
// test.
describe('confirmationRegex — ReDoS defense', () => {
  function recipeWith(confirmationRegex: string) {
    return {
      portalId: 'acme',
      version: 1,
      createdBy: 'human',
      createdAt: '2026-07-24T00:00:00Z',
      entryUrl: '',
      readySelector: 'css:form',
      steps: validDraft().steps,
      submit: { locator: { primary: 'getByRole:button[name=Submit]', fallbacks: [] }, idempotent: false },
      successCheck: { confirmationRegex, readFrom: 'css:.ok', mustContainText: [], errorMarkers: [] },
      healingPolicy: { autoHealActions: ['fill'], neverAutoHeal: ['submit'], minConfidence: 0.8, retryBudget: 2 },
    };
  }

  it('accepts an ordinary confirmation pattern', () => {
    expect(recipeSchema.safeParse(recipeWith('Booking #\\d+ confirmed')).success).toBe(true);
  });

  it('rejects a nested-quantifier shape (catastrophic backtracking)', () => {
    const r = recipeSchema.safeParse(recipeWith('(a+)+$'));
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.map((i) => i.message).join('\n')).toMatch(/catastrophic backtracking/);
  });

  it('rejects a pattern over the length cap', () => {
    const r = recipeSchema.safeParse(recipeWith('a'.repeat(201)));
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.map((i) => i.message).join('\n')).toMatch(/too long/);
  });

  it('still rejects a pattern that fails to compile as a regex', () => {
    const r = recipeSchema.safeParse(recipeWith('(unclosed'));
    expect(r.success).toBe(false);
  });
});
