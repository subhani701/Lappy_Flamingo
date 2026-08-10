// AI-guided exploration (§4 / G7) — when the deterministic explorer stops finding
// new controls but the form clearly has more (unmatched columns, or option-bearing
// controls that look like branch selectors), we ask the model: "which control,
// set to which value, most likely reveals more fields?" The extension then drives
// that suggestion, captures what appears, and loops. This is the "talk to the AI to
// reach the rest" step — the model proposes, deterministic code acts (§1 principle).
//
// AI-first with a deterministic fallback so it still helps without a model key:
// the fallback nominates option-bearing controls whose name looks like a branch
// selector (type / category / mode / load …) and proposes each of their options.

import { askModel } from './model.js';
import { hasModelKey } from '../lib/config.js';

export interface SuggestControl {
  locator: string;
  label: string;
  widgetClass: string;
  options?: string[];
}
export interface ExploreSuggestion {
  locator: string;
  value: string; // the option/value to set
  reason: string;
}

const BRANCHY = /type|category|mode|method|load|service|kind|option|nature|class|purpose|direction|incoterm|shipment/i;

function fallback(controls: SuggestControl[], tried: Set<string>): ExploreSuggestion[] {
  const out: ExploreSuggestion[] = [];
  for (const c of controls) {
    if (!c.options || c.options.length === 0) continue;
    if (!BRANCHY.test(c.label)) continue;
    for (const value of c.options.slice(0, 6)) {
      const kseen = `${c.locator}::${value}`;
      if (tried.has(kseen)) continue;
      if (/^(--|select|choose|please|none|all)\b/i.test(value.trim())) continue;
      out.push({ locator: c.locator, value, reason: `"${c.label}" looks like a branch selector` });
    }
  }
  return out.slice(0, 12);
}

function buildPrompt(controls: SuggestControl[], unmatched: string[], tried: string[], reveals: string[], hint?: string): string {
  const hintBlock = hint && hint.trim() ? `\n## Operator guidance (they know this form — follow it):\n${hint.trim()}\n` : '';
  const lines = controls
    .map((c) => `  {"locator": ${JSON.stringify(c.locator)}, "label": ${JSON.stringify(c.label)}, "widget": ${JSON.stringify(c.widgetClass)}${c.options?.length ? `, "options": [${c.options.slice(0, 20).map((o) => JSON.stringify(o)).join(', ')}]` : ''}}`)
    .join('\n');
  return `A form is a state machine: choosing certain values REVEALS more fields
(e.g. Category="Hazardous" shows cargo fields). We want to reach EVERY field. Below is
the WHOLE captured context — use all of it to reason about where the missing fields live.
${hintBlock}
## EVERY control captured so far (the full form as it stands — text fields, selects, everything):
${lines}

## Branches already opened (do NOT re-suggest these — explore beyond them):
${reveals.length ? reveals.map((r) => `  - ${r}`).join('\n') : '  (none yet)'}

## MISSING fields we still need to reach (the goal — these are probably gated behind a choice above):
${unmatched.length ? unmatched.map((u) => `  - ${u}`).join('\n') : '  (none reported — surface any control that looks like a branch selector)'}

## Already tried (do not repeat):
${tried.length ? tried.map((t) => `  - ${t}`).join('\n') : '  (none)'}

Reason about which control, set to which value, most likely reveals the MISSING fields
above (match their meaning to a branch selector, e.g. a "Hazardous" category reveals UN/IMO
fields). Prefer option-bearing controls. If the operator guidance names a control/value, use it.

## Output ONLY this JSON:
{ "suggestions": [ { "locator": "<one locator above>", "value": "<an option of that control>", "reason": "<short>" } ] }

Rules: value MUST be one of that control's options when options are listed; locator
MUST be one listed above; at most 8 suggestions; no prose, no code fences.`;
}

function stripFences(t: string): string {
  return t.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
}

export async function suggestExploration(
  controls: SuggestControl[],
  unmatched: string[],
  tried: string[],
  reveals: string[],
  hint?: string,
): Promise<{ suggestions: ExploreSuggestion[]; source: 'model' | 'fallback' }> {
  const triedSet = new Set(tried);
  if (!hasModelKey()) return { suggestions: fallback(controls, triedSet), source: 'fallback' };

  try {
    const raw = await askModel(buildPrompt(controls, unmatched, tried, reveals, hint), { json: true, label: 'explore-suggest' });
    const parsed = JSON.parse(stripFences(raw)) as { suggestions?: Array<Record<string, unknown>> };
    const validLocators = new Set(controls.map((c) => c.locator));
    const optionsByLocator = new Map(controls.map((c) => [c.locator, new Set((c.options ?? []).map((o) => o.toLowerCase()))]));
    const out: ExploreSuggestion[] = [];
    for (const s of Array.isArray(parsed.suggestions) ? parsed.suggestions : []) {
      const locator = String(s['locator'] ?? '');
      const value = String(s['value'] ?? '');
      if (!validLocators.has(locator) || !value) continue;
      const opts = optionsByLocator.get(locator);
      if (opts && opts.size > 0 && !opts.has(value.toLowerCase())) continue; // must be a real option
      if (triedSet.has(`${locator}::${value}`)) continue;
      out.push({ locator, value, reason: String(s['reason'] ?? 'model suggestion') });
    }
    // If the model returned nothing useful, fall back so exploration still advances.
    return out.length > 0 ? { suggestions: out.slice(0, 8), source: 'model' } : { suggestions: fallback(controls, triedSet), source: 'fallback' };
  } catch {
    return { suggestions: fallback(controls, triedSet), source: 'fallback' };
  }
}
