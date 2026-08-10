// AI strategy-override (§4 / §6: Claude decides, code acts) — turns operator
// guidance into CHANGES to how controls take input. The deterministic classifier
// makes a first guess (a field looks like plain text → "fill"); if the operator
// knows better ("POD is a searchable port dropdown", "Ship Date is dd/mm/yyyy"),
// this asks the model which controls should be driven DIFFERENTLY and returns
// per-control overrides in the runtime's real action vocabulary. The extension
// applies them before binding + dry-run, so the hint actually changes the input
// method — it is not just a re-run.

import { askModel } from './model.js';
import { hasModelKey } from '../lib/config.js';
import { log } from '../lib/logger.js';

export interface OverrideControl {
  locator: string;
  label: string;
  widgetClass: string;
  action: string; // current action, so the model only changes what needs changing
  tag?: string;
  role?: string;
  placeholder?: string;
  options?: string[];
  lastOutcome?: string; // previous dry-run result for this field: "held" | "missed: <note>"
}

export interface StrategyOverride {
  locator: string;
  action: 'fill' | 'select' | 'check' | 'combobox' | 'select-by-click' | 'select-many';
  strategy?: string;
  verify?: { readBack: 'value' | 'text'; match: 'exact' | 'contains' | 'prefix'; normalize: 'none' | 'digits' | 'phone' };
  note?: string;
}

const ACTIONS = ['fill', 'select', 'check', 'combobox', 'select-by-click', 'select-many'] as const;
// Dropdown-shaped actions: only valid on a control that actually IS a dropdown.
const DROPDOWN_ACTIONS = new Set(['combobox', 'select', 'select-by-click', 'select-many']);
const DROPDOWN_WIDGETS = new Set(['aria-combobox', 'async-search-select', 'creatable-select', 'native-select', 'button-group', 'radio-group', 'multi-select']);

// Evidence that a control is genuinely a dropdown (so flipping it to a dropdown
// action is legitimate): it already classifies as a dropdown widget, offers options,
// or its placeholder invites selection ("Select…", "Search…", "Choose…"). A plain
// text/number field with an "Enter …" placeholder is NOT — flipping it to combobox
// on a vague hint is what broke working fields (Account Code / Discount Code), so we
// refuse that override and keep the deterministic classification.
function looksLikeDropdown(c: OverrideControl): boolean {
  if (DROPDOWN_WIDGETS.has(c.widgetClass)) return true;
  if (c.options && c.options.length > 0) return true;
  return /select|choose|search|pick|lookup/i.test(c.placeholder ?? '');
}

function buildPrompt(controls: OverrideControl[], hint: string): string {
  const lines = controls
    .map((c) => `  {"locator": ${JSON.stringify(c.locator)}, "label": ${JSON.stringify(c.label)}, "currentAction": ${JSON.stringify(c.action)}, "widget": ${JSON.stringify(c.widgetClass)}${c.placeholder ? `, "placeholder": ${JSON.stringify(c.placeholder)}` : ''}${c.options?.length ? `, "options": [${c.options.slice(0, 12).map((o) => JSON.stringify(o)).join(', ')}]` : ''}${c.lastOutcome ? `, "lastDryRun": ${JSON.stringify(c.lastOutcome)}` : ''}}`)
    .join('\n');
  const failing = controls.filter((c) => c.lastOutcome && /^missed/i.test(c.lastOutcome));
  const priorBlock = failing.length
    ? `\n## Previous dry-run — these fields FAILED and are the ones to fix (each control's "lastDryRun" shows why):\n${failing.map((c) => `  - ${c.label} → ${c.lastOutcome}`).join('\n')}\nThe rest HELD — do not change a field that already worked.\n`
    : '';
  return `The operator gave guidance about HOW some fields on this form must be
filled, plus the RESULT of the last dry-run (what worked, what didn't). Decide which
controls should be driven DIFFERENTLY than their current action to fix the failures,
using ONLY these actions:
  - "fill"            type text
  - "select"          native <select>
  - "check"           checkbox / switch
  - "select-by-click" click the option whose label matches (segmented buttons / tiles / radios)
  - "combobox"        focus, type, then click the matching option in a popup (searchable dropdowns)
  - "select-many"      a MULTI-value control — the record's value is a delimiter-separated list

## Operator guidance:
${hint.trim()}
${priorBlock}
## Controls:
${lines}

## Output ONLY this JSON — include a control ONLY if its input method must change:
{ "overrides": [ { "locator": "<one locator above>", "action": "<action>", "strategy": "<optional>", "verify": { "readBack": "value|text", "match": "exact|contains|prefix", "normalize": "none|digits|phone" }, "note": "<why>" } ] }

Rules: locator MUST be one listed; do not include controls that are already correct;
no prose, no code fences.`;
}

function stripFences(t: string): string {
  return t.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
}

export async function strategyOverrides(controls: OverrideControl[], hint: string): Promise<{ overrides: StrategyOverride[]; source: 'model' | 'fallback' }> {
  if (!hasModelKey() || !hint.trim() || controls.length === 0) return { overrides: [], source: 'fallback' };
  try {
    const raw = await askModel(buildPrompt(controls, hint), { json: true, label: 'strategy-overrides' });
    const parsed = JSON.parse(stripFences(raw)) as { overrides?: Array<Record<string, unknown>> };
    const byLocator = new Map(controls.map((c) => [c.locator, c]));
    const out: StrategyOverride[] = [];
    const rejected: string[] = [];
    for (const o of Array.isArray(parsed.overrides) ? parsed.overrides : []) {
      const locator = String(o['locator'] ?? '');
      const action = String(o['action'] ?? '');
      const control = byLocator.get(locator);
      if (!control || !(ACTIONS as readonly string[]).includes(action)) continue;
      // Guard 1: never flip a non-dropdown control (plain text/number) into a dropdown
      // action — that broke working fields when a vague hint was applied too broadly.
      if (DROPDOWN_ACTIONS.has(action) && !looksLikeDropdown(control)) {
        rejected.push(`${control.label} → ${action} (not a dropdown)`);
        continue;
      }
      // Guard 2: never flip a searchable dropdown to plain "fill" — that types raw
      // text without PICKING an option, so the field isn't really committed (the
      // Origin/Destination "type NYC as text" regression). Keep it a combobox.
      if (action === 'fill' && DROPDOWN_WIDGETS.has(control.widgetClass)) {
        rejected.push(`${control.label} → fill (is a dropdown — must pick, not type)`);
        continue;
      }
      const v = o['verify'] as Record<string, unknown> | undefined;
      const verify =
        action === 'combobox' || action === 'select-by-click' || action === 'select-many'
          ? {
              readBack: (v?.['readBack'] === 'text' ? 'text' : 'value') as 'value' | 'text',
              match: (['exact', 'contains', 'prefix'].includes(String(v?.['match'])) ? String(v?.['match']) : 'contains') as 'exact' | 'contains' | 'prefix',
              normalize: (['none', 'digits', 'phone'].includes(String(v?.['normalize'])) ? String(v?.['normalize']) : 'none') as 'none' | 'digits' | 'phone',
            }
          : undefined;
      out.push({
        locator,
        action: action as StrategyOverride['action'],
        ...(typeof o['strategy'] === 'string' && o['strategy']
          ? { strategy: String(o['strategy']) }
          : action === 'combobox'
            ? { strategy: 'combobox-type-pick' }
            : action === 'select-by-click'
              ? { strategy: 'select-by-click' }
              : action === 'select-many'
                ? { strategy: 'select-many' }
                : {}),
        ...(verify ? { verify } : {}),
        ...(typeof o['note'] === 'string' ? { note: String(o['note']) } : {}),
      });
    }
    if (rejected.length > 0) log.info(`strategy-overrides: refused ${rejected.length} implausible change(s): ${rejected.join('; ')}`);
    return { overrides: out, source: 'model' };
  } catch {
    return { overrides: [], source: 'fallback' };
  }
}
