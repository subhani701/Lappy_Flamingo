// Draft a successCheck FROM a captured confirmation page (§5.2, Phase E) — the
// "second map-fields pass". Deterministic (no LLM): infer the confirmation-number
// shape as a regex, a stable success phrase, and the error markers from captured
// FAILURE pages. A human ratifies the result (invariant #7 — the machine proposes,
// the human confirms). This is what replaces the unsafe placeholder successCheck.

import type { SuccessCheck } from '../recipe/recipe.js';

const clean = (s: string): string => s.replace(/\s+/g, ' ').trim();

// Generalise a concrete confirmation token into a regex: runs of capitals →
// [A-Z]{n}, digit runs → \d{n,} (with slack), separators kept literal.
// "CAL-27751494" → ^[A-Z]{3}-\d{6,}$
export function inferConfirmationRegex(token: string): string {
  const parts = token.match(/[A-Z]+|[0-9]+|[^A-Z0-9]+/g) ?? [];
  const body = parts
    .map((p) => {
      if (/^[A-Z]+$/.test(p)) return `[A-Z]{${p.length}}`;
      if (/^[0-9]+$/.test(p)) return `\\d{${Math.max(4, p.length - 2)},}`;
      return p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('');
  return `^${body}$`;
}

// The most confirmation-number-like token in the text: a code with letters AND
// digits (CAL-27751494, SUS-000123), else a long bare digit run.
function findConfirmationToken(text: string): string | undefined {
  const tokens = clean(text).split(/\s+/);
  const coded = tokens.find((t) => /^[A-Z]{2,5}-?\d{4,}$/.test(t));
  if (coded) return coded;
  return tokens.find((t) => /^\d{6,}$/.test(t));
}

const SUCCESS_WORDS = /(confirmed|successful(?:ly)?|created|booked|submitted|accepted|thank you)/i;
const ERROR_WORDS = /(error|failed|failure|invalid|required|already exists|not saved|correct the errors|try again|rejected|denied)/i;

// A short stable phrase around the first success word (used as mustContainText).
function successPhrase(text: string): string | undefined {
  const m = SUCCESS_WORDS.exec(clean(text));
  if (!m) return undefined;
  // the sentence/segment containing it, trimmed to a few words
  const around = clean(text).slice(Math.max(0, m.index - 20), m.index + 20);
  const words = around.split(/\s+/);
  const at = words.findIndex((w) => SUCCESS_WORDS.test(w));
  return words.slice(Math.max(0, at - 1), at + 1).join(' ') || m[0];
}

// Error markers: short phrases from FAILURE captures that carry an error word.
function extractErrorMarkers(failureTexts: string[]): string[] {
  const out = new Set<string>();
  for (const t of failureTexts) {
    const sentences = clean(t).split(/[.!?]|\n/);
    for (const s of sentences) {
      const m = ERROR_WORDS.exec(s);
      if (m) {
        const words = s.trim().split(/\s+/);
        const at = words.findIndex((w) => ERROR_WORDS.test(w));
        out.add(words.slice(Math.max(0, at - 1), at + 2).join(' ').replace(/[.:,]$/, '').trim());
      }
    }
  }
  return [...out].filter(Boolean).slice(0, 8);
}

export interface DraftedSuccessCheck extends SuccessCheck {
  notes: string[]; // what was inferred / what the human should verify
}

export function draftSuccessCheck(confirmationText: string, failureTexts: string[] = [], readFrom = 'css:body'): DraftedSuccessCheck {
  const notes: string[] = [];
  const token = findConfirmationToken(confirmationText);
  const confirmationRegex = token ? inferConfirmationRegex(token) : '.+';
  if (!token) notes.push('No confirmation-number token found — confirmationRegex left as ".+"; SET A REAL ONE.');
  else notes.push(`Inferred confirmationRegex from "${token}".`);

  const phrase = successPhrase(confirmationText);
  const mustContainText = phrase ? [phrase] : [];
  if (!phrase) notes.push('No success wording found — mustContainText empty; add the portal\'s success phrase.');

  const errorMarkers = extractErrorMarkers(failureTexts);
  if (errorMarkers.length === 0) notes.push('No failure captures provided — errorMarkers empty; capture an error page (§7.1).');

  return { confirmationRegex, readFrom, mustContainText, errorMarkers, notes };
}
