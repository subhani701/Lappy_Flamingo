// F6 — Widget Contract derivation (pure) — LEARNER-V2-DESIGN §F6.
//
// The live probe (runner/src/probe-widget.ts) types a value into a widget and
// captures a SERIALIZABLE observation of what appeared: the candidate overlay
// containers (their classes/role/size) and their row candidates. This module turns
// that observation into a `WidgetContract` — a stable optionContainer + optionRow
// selector and a commit mechanism — deterministically and WITHOUT touching the DOM,
// so every branch is unit-testable. The run-time then follows the contract instead
// of guessing from a hardcoded container list (no per-portal runtime patches).

import type { WidgetContract, CommitMechanism } from './recipe.js';

export interface RowCandidate {
  tag: string;
  role?: string;
  classes: string[];
  clickable: boolean; // cursor:pointer, role=option, or a click handler heuristic
  text: string;
}

export interface OverlayCandidate {
  role?: string;
  classes: string[];
  width: number;
  height: number;
  rows: RowCandidate[];
}

export interface WidgetObservation {
  viewport: { w: number; h: number };
  overlays: OverlayCandidate[]; // containers that appeared/became visible after typing
}

// A class token that actually identifies a component, vs a generic Tailwind utility.
const SEMANTIC_CLASS = /popover-container|listbox|dropdown|menu|autocomplete|combobox|cmdk|command|select-content|options?-|results?-|suggestion/i;
// A "chrome" token that marks a floating panel (border/shadow/rounded).
const CHROME_CLASS = /^(border(-\d+)?|shadow(-\w+)?|rounded(-\w+)?)$/;
const POSITION_CLASS = /^(absolute|fixed)$/;

// Build a stable CSS selector for the option CONTAINER from its role/classes.
export function containerSelector(o: OverlayCandidate): string {
  if (o.role && /^(listbox|menu|dialog|grid|tree)$/.test(o.role)) return `[role="${o.role}"]`;
  const semantic = o.classes.find((c) => SEMANTIC_CLASS.test(c));
  if (semantic) return `[class*="${semantic}"]`;
  // A floating panel: positioning token + a chrome token (border/shadow/rounded).
  const pos = o.classes.find((c) => POSITION_CLASS.test(c));
  const chrome = o.classes.find((c) => CHROME_CLASS.test(c));
  if (pos && chrome) return `[class*="${pos}"][class*="${chrome}"]`;
  if (pos) return `[class*="${pos}"]`;
  // Last resort: the longest, most distinctive class token.
  const best = [...o.classes].filter((c) => c.length >= 3).sort((a, b) => b.length - a.length)[0];
  return best ? `[class*="${best}"]` : '';
}

// Build a stable CSS selector for the option ROWS from their role/classes.
export function rowSelector(rows: RowCandidate[]): string | undefined {
  if (rows.length === 0) return undefined;
  if (rows.some((r) => r.role === 'option')) return '[role="option"]';
  if (rows.some((r) => r.classes.includes('cmdk-item'))) return '[cmdk-item]';
  if (rows.some((r) => r.classes.some((c) => /cursor-pointer/.test(c)))) return '[class*="cursor-pointer"]';
  // Most common non-generic class token shared across the rows.
  const freq = new Map<string, number>();
  for (const r of rows) for (const c of new Set(r.classes)) if (c.length >= 3) freq.set(c, (freq.get(c) ?? 0) + 1);
  const shared = [...freq.entries()].filter(([, n]) => n >= Math.ceil(rows.length / 2)).sort((a, b) => b[1] - a[1])[0];
  return shared ? `[class*="${shared[0]}"]` : undefined;
}

export function commitMechanism(o: OverlayCandidate): CommitMechanism {
  const clickableRows = o.rows.filter((r) => r.clickable);
  if (clickableRows.length === 0 && o.rows.length === 0) return 'enter-key';
  if (o.role === 'dialog' || o.classes.some((c) => /dialog|modal/i.test(c))) return 'modal-row-select';
  return 'click-option';
}

// Pick the overlay that is actually an options panel: visible, NOT the full page,
// with the most row candidates. Then derive the contract. Returns null when nothing
// option-like appeared (e.g. a native <select>, or a field that commits free text)
// — the run-time then falls back to its global heuristics.
export function deriveContract(obs: WidgetObservation): WidgetContract | null {
  const notFullPage = obs.overlays.filter((o) => !(o.width > obs.viewport.w * 0.9 && o.height > obs.viewport.h * 0.9));
  const withRows = notFullPage.filter((o) => o.rows.length > 0);
  const pool = withRows.length > 0 ? withRows : notFullPage;
  if (pool.length === 0) return null;

  // Prefer the panel with the most rows (a real results list), then the smallest
  // (a focused dropdown over a broad container).
  const best = [...pool].sort((a, b) => b.rows.length - a.rows.length || a.width * a.height - b.width * b.height)[0]!;
  const optionContainer = containerSelector(best);
  if (!optionContainer) return null;
  return {
    optionContainer,
    ...(rowSelector(best.rows) ? { optionRow: rowSelector(best.rows)! } : {}),
    commit: commitMechanism(best),
  };
}
