// AI widget-strategy resolver (§4 / §6 principle: Claude decides, code acts) — when
// the deterministic classifier can't place a control (widgetClass 'unknown' or an
// unsupported shape), we ask the model HOW to drive it from its DOM signals plus any
// operator hint, and get back a strategy expressed ONLY in the runtime's existing
// action vocabulary. The extension then drives it — a new widget shape is fixed
// in-panel instead of landing in "missed". If the model can't map it to a supported
// action, it stays honestly unsupported (never a fabricated strategy).

import { askModel } from './model.js';
import { hasModelKey } from '../lib/config.js';

export interface WidgetSignals {
  tag: string;
  type?: string;
  role?: string;
  accessibleName: string;
  placeholder?: string;
  ariaHasPopup?: string;
  ariaAutocomplete?: string;
  options?: string[];
  containerClass?: string;
}

// Mirrors shared StrategyHint, but produced by the model and re-validated here.
export interface WidgetStrategy {
  action: 'fill' | 'select' | 'check' | 'combobox' | 'select-by-click' | 'select-many';
  inputTier: 'dom' | 'native' | 'cdp';
  strategy?: string;
  verify?: { readBack: 'value' | 'text'; match: 'exact' | 'contains' | 'prefix'; normalize: 'none' | 'digits' | 'phone' };
  supported: boolean;
  note?: string;
  source: 'model' | 'fallback';
}

const ACTIONS = ['fill', 'select', 'check', 'combobox', 'select-by-click', 'select-many'] as const;

function buildPrompt(s: WidgetSignals, hint?: string): string {
  const hintBlock = hint && hint.trim() ? `\nOperator guidance (trust it): ${hint.trim()}\n` : '';
  return `A form control could not be classified deterministically. Decide how a
generic runtime should DRIVE it, using ONLY these actions:
  - "fill"            type text into an <input>/<textarea>
  - "select"          choose an option in a native <select>
  - "check"           toggle a checkbox / switch
  - "select-by-click" click the option whose visible label matches (segmented buttons / tiles / radios)
  - "combobox"        focus, type, then click the matching option in a popup list (searchable dropdowns)
  - "select-many"      a MULTI-value control (native <select multiple>, or a tag/chip-style
                       combobox) — the record's value is a delimiter-separated list
${hintBlock}
## Control signals:
${JSON.stringify(s)}

## Output ONLY this JSON:
{ "action": "<one of the actions>", "strategy": "<optional short name>", "verify": { "readBack": "value|text", "match": "exact|contains|prefix", "normalize": "none|digits|phone" }, "supported": true, "note": "<why>" }

If NONE of these actions can drive it (e.g. a calendar-popup date picker, a file
upload, a drawing canvas), return { "supported": false, "note": "<what it is>" }.
No prose, no code fences.`;
}

function stripFences(t: string): string {
  return t.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
}

export async function classifyWidgetWithAI(signals: WidgetSignals, hint?: string): Promise<WidgetStrategy> {
  const unsupported: WidgetStrategy = { action: 'fill', inputTier: 'native', supported: false, note: 'no model key — left unsupported', source: 'fallback' };
  if (!hasModelKey()) return unsupported;

  try {
    const raw = await askModel(buildPrompt(signals, hint), { json: true, label: 'classify-widget' });
    const p = JSON.parse(stripFences(raw)) as Record<string, unknown>;
    if (p['supported'] === false) {
      return { action: 'fill', inputTier: 'native', supported: false, note: String(p['note'] ?? 'model could not map it to a supported action'), source: 'model' };
    }
    const action = String(p['action'] ?? '');
    if (!(ACTIONS as readonly string[]).includes(action)) return { ...unsupported, note: `model proposed unusable action "${action}"`, source: 'model' };
    // combobox MUST carry a verify (the recipe schema requires it). Default one if absent.
    const v = p['verify'] as Record<string, unknown> | undefined;
    const verify =
      action === 'combobox' || action === 'select-by-click' || action === 'select-many'
        ? {
            readBack: (v?.['readBack'] === 'text' ? 'text' : 'value') as 'value' | 'text',
            match: (['exact', 'contains', 'prefix'].includes(String(v?.['match'])) ? String(v?.['match']) : 'contains') as 'exact' | 'contains' | 'prefix',
            normalize: (['none', 'digits', 'phone'].includes(String(v?.['normalize'])) ? String(v?.['normalize']) : 'none') as 'none' | 'digits' | 'phone',
          }
        : undefined;
    return {
      action: action as WidgetStrategy['action'],
      inputTier: 'native',
      ...(typeof p['strategy'] === 'string' && p['strategy']
        ? { strategy: String(p['strategy']) }
        : action === 'combobox'
          ? { strategy: 'combobox-type-pick' }
          : action === 'select-by-click'
            ? { strategy: 'select-by-click' }
            : action === 'select-many'
              ? { strategy: 'select-many' }
              : {}),
      ...(verify ? { verify } : {}),
      supported: true,
      note: String(p['note'] ?? 'ai-classified'),
      source: 'model',
    };
  } catch {
    return unsupported;
  }
}
