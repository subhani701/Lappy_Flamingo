// F6 — Widget Contract derivation (pure) — LEARNER-V2-DESIGN §F6.
//
// The live probe (runner/src/probe-widget.ts) types a value into a widget and
// captures a SERIALIZABLE observation of what appeared: the candidate overlay
// containers (their classes/role/size) and their row candidates. This module turns
// that observation into a `WidgetContract` — a stable optionContainer + optionRow
// selector and a commit mechanism — deterministically and WITHOUT touching the DOM,
// so every branch is unit-testable. The run-time then follows the contract instead
// of guessing from a hardcoded container list (no per-portal runtime patches).

import type { WidgetContract, CommitMechanism, Verify } from '../recipe/recipe.js';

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
// SHELL/ARTIFACT tokens — layout shells, page frames, tab strips, upload/drop zones. A container
// identified ONLY by one of these is NOT an options panel: it is the app frame or an upload
// widget. Such a match must never become a learned contract (false-positive guard). This is what
// caught "Ready to Load → [class*=flexlayout__tab]" — a page shell, not a dropdown.
const SHELL_CLASS = /flexlayout|__tab|(^|[-_])tabs?([-_]|$)|(^|[-_])layout([-_]|$)|(^|[-_])page([-_]|$)|(^|[-_])root([-_]|$)|(^|[-_])app([-_]|$)|sidebar|navbar|(^|[-_])header([-_]|$)|(^|[-_])footer([-_]|$)|backdrop|overlay-root|modal-root|upload|dropzone|(^|[-_])drag/i;
export const isShellClass = (c: string): boolean => SHELL_CLASS.test(c);
// A dropdown/listbox is a SMALL floating panel. Anything occupying most of the viewport is a
// layout region, not an options panel — reject by area as a structural backstop.
const MAX_PANEL_AREA_FRACTION = 0.6;

// Build a stable CSS selector for the option CONTAINER from its role/classes. Shell/artifact
// tokens are never used to identify a panel — a match on one means "this is not a dropdown".
export function containerSelector(o: OverlayCandidate): string {
  if (o.role && /^(listbox|menu|grid|tree)$/.test(o.role)) return `[role="${o.role}"]`;
  const usable = o.classes.filter((c) => !isShellClass(c));
  const semantic = usable.find((c) => SEMANTIC_CLASS.test(c));
  if (semantic) return `[class*="${semantic}"]`;
  // A floating panel: positioning token + a chrome token (border/shadow/rounded).
  const pos = usable.find((c) => POSITION_CLASS.test(c));
  const chrome = usable.find((c) => CHROME_CLASS.test(c));
  if (pos && chrome) return `[class*="${pos}"][class*="${chrome}"]`;
  // A dialog role only counts once we've cleared the shell check (a modal options panel).
  if (o.role === 'dialog') return `[role="dialog"]`;
  if (pos) return `[class*="${pos}"]`;
  // Last resort: the longest, most distinctive NON-shell class token.
  const best = [...usable].filter((c) => c.length >= 3).sort((a, b) => b.length - a.length)[0];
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

// --- the remaining three strategies, derived from the widget CLASS + the observed rows --------

export type OpenStrategy = 'click' | 'focus' | 'type';
export type DiscoveryStrategy = 'static' | 'type-to-search';
export type SelectStrategy = 'exact' | 'contains' | 'prefix';

// A hint carried alongside the observation so the derivation can distinguish a static Radix
// Select (options already present once opened) from a server-backed search (options load on
// type) and from a calendar. Optional → old callers still work.
export interface ContractHint {
  widgetClass?: string;
}

const ASYNC_CLASSES = new Set(['async-search-select', 'creatable-select']);
// Static: options/days are already in the DOM once the widget is open (no per-keystroke fetch).
const STATIC_CLASSES = new Set(['aria-combobox', 'native-select', 'date-picker']);

// OPEN: async searches only reveal options once typed; static lists open on click; a calendar
// opens on click. Default click — the safest reveal for an unknown widget.
export function openStrategy(widgetClass: string | undefined): OpenStrategy {
  if (widgetClass && ASYNC_CLASSES.has(widgetClass)) return 'type';
  return 'click';
}

// DISCOVERY: server-backed searches materialise options per keystroke; everything else has its
// options in the DOM once open.
export function discoveryStrategy(widgetClass: string | undefined): DiscoveryStrategy {
  if (widgetClass && ASYNC_CLASSES.has(widgetClass)) return 'type-to-search';
  if (widgetClass && STATIC_CLASSES.has(widgetClass)) return 'static';
  return 'type-to-search';
}

// SELECT: if the observed option rows are short exact labels (a fixed enum like Incoterms) match
// exactly; otherwise the server label usually CONTAINS the value ("Mumbai Port (INMUN)") — the
// safe default that the run-time already applies.
export function selectStrategy(rows: RowCandidate[]): SelectStrategy {
  const texts = rows.map((r) => r.text.trim()).filter(Boolean);
  if (texts.length > 0 && texts.every((t) => t.length <= 24 && !/[(),]/.test(t))) return 'contains';
  return 'contains';
}

// VERIFY: how the run-time proves the widget committed. A combobox/search commits a text value
// read back from .value; a calendar commits a date string. Contains-match tolerates the server
// echoing a fuller label than the typed value.
export function verifyStrategy(_widgetClass: string | undefined): Verify {
  return { readBack: 'value', match: 'contains', normalize: 'none' };
}

// Pick the overlay that is actually an options panel: visible, NOT the full page,
// with the most row candidates. Then derive the contract. Returns null when nothing
// option-like appeared (e.g. a native <select>, or a field that commits free text)
// — the run-time then falls back to its global heuristics.
export function deriveContract(obs: WidgetObservation, hint: ContractHint = {}): WidgetContract | null {
  const vpArea = Math.max(1, obs.viewport.w * obs.viewport.h);
  // A valid options panel is a SMALL floating region (area guard) that is NOT a layout shell
  // (class guard) and actually CONTAINS option rows (a panel with no rows proves nothing).
  const candidates = obs.overlays.filter(
    (o) =>
      o.rows.length > 0 &&
      (o.width * o.height) / vpArea <= MAX_PANEL_AREA_FRACTION &&
      !(o.width > obs.viewport.w * 0.9 && o.height > obs.viewport.h * 0.9) &&
      !(o.classes.some(isShellClass) && !(o.role && /^(listbox|menu|grid)$/.test(o.role))),
  );
  if (candidates.length === 0) return null;

  // Prefer the panel with the most rows (a real results list), then the smallest
  // (a focused dropdown over a broad container).
  const best = [...candidates].sort((a, b) => b.rows.length - a.rows.length || a.width * a.height - b.width * b.height)[0]!;
  const optionContainer = containerSelector(best);
  // Empty, or a selector that still resolves to a shell token → not a learnable contract.
  if (!optionContainer || isShellClass(optionContainer)) return null;
  return {
    open: openStrategy(hint.widgetClass),
    discovery: discoveryStrategy(hint.widgetClass),
    optionContainer,
    ...(rowSelector(best.rows) ? { optionRow: rowSelector(best.rows)! } : {}),
    select: selectStrategy(best.rows),
    commit: commitMechanism(best),
    verify: verifyStrategy(hint.widgetClass),
  };
}
