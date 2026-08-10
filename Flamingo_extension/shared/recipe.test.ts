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

describe('select-many contract (multi-value fields)', () => {
  function selectManyStep(extra: Record<string, unknown>) {
    const d = validDraft();
    d.steps.push({
      id: 'tags',
      bindsTo: 'tags',
      locator: { primary: 'getByLabel:Tags', fallbacks: [] },
      action: 'select-many',
      idempotent: true,
      ...extra,
    } as never);
    return d;
  }

  it('rejects a select-many with no verify — same rule as combobox, a typed/clicked pick is never proven without reading back', () => {
    expect(issues(selectManyStep({})).join('\n')).toMatch(/select-many steps must declare a verify/);
  });

  it('accepts a select-many that declares verify', () => {
    const d = selectManyStep({ verify: { readBack: 'text', match: 'contains' } });
    expect(draftRecipeSchema.safeParse(d).success).toBe(true);
  });

  it('accepts a custom multiDelimiter on a select-many step', () => {
    const d = selectManyStep({ verify: { readBack: 'text', match: 'contains' }, multiDelimiter: '|' });
    expect(draftRecipeSchema.safeParse(d).success).toBe(true);
  });

  it('rejects a multiDelimiter on any action other than select-many', () => {
    const d = validDraft();
    (d.steps[0] as { multiDelimiter?: string }).multiDelimiter = ',';
    expect(issues(d).join('\n')).toMatch(/multiDelimiter only applies to a "select-many" step/);
  });
});

describe('repeat groups (the fix for the wrong-row-corruption bug)', () => {
  function repeatField(extra: Record<string, unknown> = {}) {
    return {
      id: 'qty',
      bindsTo: 'qty',
      locator: { primary: 'getByLabel:Qty', fallbacks: [] },
      action: 'fill',
      idempotent: true,
      ...extra,
    };
  }
  function repeatGroup(extra: Record<string, unknown> = {}) {
    return {
      id: 'line-items',
      rowLocator: { primary: 'css:table.line-items tbody tr', fallbacks: [] },
      bindsToArray: 'lineItems',
      fields: [repeatField()],
      ...extra,
    };
  }

  it('an old draft with no repeatGroups key parses unchanged, defaulting to []', () => {
    const parsed = draftRecipeSchema.parse(validDraft());
    expect(parsed.repeatGroups).toEqual([]);
  });

  it('accepts a well-formed repeat group', () => {
    const d = { ...validDraft(), repeatGroups: [repeatGroup()] };
    expect(draftRecipeSchema.safeParse(d).success).toBe(true);
  });

  it('rejects getByLabelNth inside a row template — the positional escape hatch that caused the original bug', () => {
    const d = {
      ...validDraft(),
      repeatGroups: [repeatGroup({ fields: [repeatField({ locator: { primary: 'getByLabelNth:Qty|3', fallbacks: [] } })] })],
    };
    expect(issues(d).join('\n')).toMatch(/getByLabelNth is not valid inside a repeat-group/);
  });

  it('rejects two fields in the SAME row template sharing one row-relative locator', () => {
    const d = {
      ...validDraft(),
      repeatGroups: [
        repeatGroup({
          fields: [
            repeatField({ id: 'qty', locator: { primary: 'getByLabel:Amount', fallbacks: [] } }),
            repeatField({ id: 'price', locator: { primary: 'getByLabel:Amount', fallbacks: [] } }),
          ],
        }),
      ],
    };
    expect(issues(d).join('\n')).toMatch(/duplicate locator/);
  });

  it('does NOT flag a row-relative locator string that happens to match a flat step\'s locator — different resolution roots, not a real collision', () => {
    const d = validDraft();
    d.steps.push({ id: 'header-qty', bindsTo: 'headerQty', locator: { primary: 'getByLabel:Qty', fallbacks: [] }, action: 'fill', idempotent: true } as never);
    (d as Record<string, unknown>)['repeatGroups'] = [repeatGroup()]; // also uses getByLabel:Qty, row-relative
    expect(draftRecipeSchema.safeParse(d).success).toBe(true);
  });

  it('rejects a repeat group whose bindsToArray collides with an existing flat step\'s bindsTo', () => {
    const d = validDraft(); // has a flat step bound to "POL"
    (d as Record<string, unknown>)['repeatGroups'] = [repeatGroup({ bindsToArray: 'POL' })];
    expect(issues(d).join('\n')).toMatch(/already bound by a flat step/);
  });

  it('requires verify on a combobox row field, same rule as a flat step', () => {
    const d = {
      ...validDraft(),
      repeatGroups: [repeatGroup({ fields: [repeatField({ action: 'combobox' })] })],
    };
    expect(issues(d).join('\n')).toMatch(/combobox fields must declare a verify/);
  });

  it('an old FULL recipe with no repeatGroups key parses unchanged, defaulting to []', () => {
    const recipe = {
      portalId: 'acme',
      version: 1,
      createdBy: 'human',
      createdAt: '2026-07-24T00:00:00Z',
      entryUrl: '',
      readySelector: 'css:form',
      steps: validDraft().steps,
      submit: { locator: { primary: 'getByRole:button[name=Submit]', fallbacks: [] }, idempotent: false },
      successCheck: { confirmationRegex: '^.+$', readFrom: 'css:.ok', mustContainText: [], errorMarkers: [] },
      healingPolicy: { autoHealActions: ['fill'], neverAutoHeal: ['submit'], minConfidence: 0.8, retryBudget: 2 },
    };
    const parsed = recipeSchema.parse(recipe);
    expect(parsed.repeatGroups).toEqual([]);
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

describe('confirmationRegex — ReDoS defense (§5.2 evaluateSuccess runs it against untrusted page text)', () => {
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

  it('accepts an ordinary confirmation-code pattern', () => {
    expect(recipeSchema.safeParse(recipeWith('^BK-\\d{6,10}$')).success).toBe(true);
  });

  it('rejects a pattern longer than 200 characters', () => {
    const r = recipeSchema.safeParse(recipeWith('a'.repeat(201)));
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.some((i) => /too long/.test(i.message))).toBe(true);
  });

  it('rejects the classic catastrophic-backtracking shape (a+)+', () => {
    const r = recipeSchema.safeParse(recipeWith('^(a+)+$'));
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.some((i) => /catastrophic backtracking/.test(i.message))).toBe(true);
  });

  it('rejects the (a*)+ and (a+)* variants too', () => {
    expect(recipeSchema.safeParse(recipeWith('(a*)+')).success).toBe(false);
    expect(recipeSchema.safeParse(recipeWith('(a+)*')).success).toBe(false);
  });

  it('still rejects a syntactically invalid regex', () => {
    expect(recipeSchema.safeParse(recipeWith('(unclosed')).success).toBe(false);
  });
});
