// Sample-value generation (§4.1 step 4 support) — produces realistic dry-run values
// for a learned form when there is no CSV record. In CSV-free (self-schema) learning
// the extension has the field list but no data to fill with; this service invents a
// plausible value per field so the dry-run can exercise the real fill path.
//
// AI-first, deterministic-fallback: if a model key is set the LLM proposes values
// (respecting widget class + options); otherwise — or if the model errors — a
// deterministic generator does the job from the field name + options, so a dry-run
// value always exists even offline. These values NEVER reach a submit (dry-run only).

import { askModel } from './model.js';
import { hasModelKey } from '../lib/config.js';

export interface SampleField {
  field: string; // the record key (self-schema slug or CSV column)
  widgetClass: string;
  name?: string; // the control's accessible name (a hint for the value)
  options?: string[]; // for selects/button-groups/comboboxes — value MUST be one of these
  type?: string; // 'number' | 'string' | ...
  lastValue?: string; // the value tried last run
  lastOutcome?: string; // "held" | "missed: <note>" — so a held value is reused, a failed one retried
}

export interface SampleValues {
  values: Record<string, string>;
  source: 'model' | 'fallback';
}

// Any control that offers a fixed option list must be filled with ONE of those
// options — otherwise the dropdown never selects. This includes comboboxes and
// creatable/aria selects, not just native selects, so a captured dropdown always
// gets a real value rather than a free-text AI guess.
function hasOptions(f: SampleField): boolean {
  return Array.isArray(f.options) && f.options.length > 0;
}

// Deterministic value from a field's own signals — the offline backstop.
function deterministicValue(f: SampleField): string {
  if (f.options && f.options.length > 0) {
    // Prefer a non-placeholder option (skip a leading "Select…"/"--").
    const real = f.options.find((o) => !/^(--|select|choose|please|none)\b/i.test(o.trim())) ?? f.options[0]!;
    return real;
  }
  const n = `${f.name ?? f.field}`.toLowerCase();
  if (f.type === 'number' || f.widgetClass === 'number') return /year/.test(n) ? '2026' : /qty|quantity|count|pieces|packages/.test(n) ? '3' : /weight|kg/.test(n) ? '250' : '42';
  if (/e-?mail/.test(n)) return 'ops.test@voltusfreight.example';
  if (/phone|mobile|tel|whatsapp|contact number/.test(n)) return '+91 9876543210';
  if (/date|dob|etd|eta/.test(n)) return '2026-02-15';
  if (/url|website|web|link/.test(n)) return 'https://example.com';
  if (/company|organization|organisation|shipper|consignee|customer|competitor|carrier|vendor/.test(n)) return 'Acme Logistics Pvt Ltd';
  if (/name/.test(n)) return 'Test Sample';
  if (/city|origin|destination|port|country|airport|location/.test(n)) return 'Mumbai';
  if (/awb|waybill|number|no\.?|reference|ref|code|id/.test(n)) return 'TST-100245';
  if (/amount|price|value|cost|rate/.test(n)) return '1000';
  return 'Sample';
}

function fallback(fields: SampleField[]): SampleValues {
  const values: Record<string, string> = {};
  for (const f of fields) values[f.field] = deterministicValue(f);
  return { values, source: 'fallback' };
}

function buildPrompt(fields: SampleField[], hint?: string): string {
  const hintBlock = hint && hint.trim() ? `\n## Operator guidance (USE THESE VALUES — they override the defaults):\n${hint.trim()}\n` : '';
  const lines = fields
    .map((f) => {
      const opts = f.options?.length ? ` · MUST be exactly one of: [${f.options.slice(0, 20).join(' | ')}]` : '';
      const prior = f.lastOutcome
        ? f.lastOutcome.startsWith('held')
          ? ` · last run HELD with "${f.lastValue ?? ''}" — reuse that value`
          : ` · last run FAILED (${f.lastOutcome})${f.lastValue ? ` with "${f.lastValue}"` : ''} — try a DIFFERENT plausible value`
        : '';
      return `  - "${f.field}" (${f.widgetClass}${f.type ? `, ${f.type}` : ''})${f.name ? ` — label: "${f.name}"` : ''}${opts}${prior}`;
    })
    .join('\n');
  return `You generate ONE realistic sample value per form field, for a DRY RUN that
fills a logistics/freight form and never submits. Values must be plausible for the
field's meaning and valid for its widget. When the operator names a value to use for
a field (e.g. a name, a code), USE IT for that field. Where a field's last run HELD,
reuse that value; where it FAILED, try a different plausible one.
${hintBlock}
## Fields:
${lines}

## Rules (strict):
- Output ONLY a JSON object mapping each exact field key to a single string value.
- For a field that lists allowed options, the value MUST be EXACTLY one of them.
- Numbers as plain digits; dates as YYYY-MM-DD; emails/phones well-formed.
- Every field key above MUST appear exactly once. No prose, no code fences.`;
}

function stripFences(text: string): string {
  return text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
}

export async function generateSampleValues(fields: SampleField[], hint?: string): Promise<SampleValues> {
  if (fields.length === 0) return { values: {}, source: 'fallback' };
  if (!hasModelKey()) return fallback(fields);

  try {
    const raw = await askModel(buildPrompt(fields, hint), { json: true, label: 'sample-values' });
    const parsed = JSON.parse(stripFences(raw)) as Record<string, unknown>;
    const values: Record<string, string> = {};
    for (const f of fields) {
      const v = parsed[f.field];
      let s = v === undefined || v === null ? '' : String(v);
      // Guard ANY option-bearing control: the value MUST be one of its real options,
      // or the dropdown won't select. If the model drifted (or returned free text),
      // snap back to a real option. Covers comboboxes, not just native selects.
      if (hasOptions(f) && !f.options!.some((o) => o.trim().toLowerCase() === s.trim().toLowerCase())) {
        s = deterministicValue(f); // picks a real, non-placeholder option
      }
      if (!s) s = deterministicValue(f);
      values[f.field] = s;
    }
    return { values, source: 'model' };
  } catch {
    // Any model/parse failure → deterministic values, so a dry-run is never blocked.
    return fallback(fields);
  }
}
