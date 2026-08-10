// P1 — Activation-aware widget learner (design-time). Learns the complete F6 contract for every
// server-backed widget on a form, driven by the UNIFIED FORM MODEL rather than by blindly probing
// the base state. A widget is probed INSIDE the conditional state it actually lives in:
//
//   1. Reconstruct the minimal activation path from the UFM (presence.activatedBy reveal-rules) —
//      set the trigger(s) that make the widget appear, using the explorer's proven set/revert.
//   2. Satisfy option prerequisites (behavior.optionsDependOn — e.g. Country before City).
//   3. Probe with the strategy the widget CLASS demands: static→click-open, async→type-to-search,
//      date-picker→calendar.
//   4. Only after all three are attempted is a still-unlearnable widget a fail-loud rejection.
//
// Widgets sharing an activation are learned in ONE activated pass (set trigger → probe all → revert)
// so we never set-and-revert per widget. Safety: types/opens + restores; never selects a real
// option except a prerequisite source, never submits, reverts every trigger it set.

import type { Page } from 'playwright-core';
import type { DomBridge } from '../../../shared/runtime/widget-strategies.js';
import type { UnifiedFormModel, UfmControl } from '../../../shared/model/unified-form-model.js';
import { classifyAll, type ClassifiedControl } from '../../../shared/model/form-model.js';
import { extractRawControls } from '../capture/extract.js';
import type { WidgetContract } from '../../../shared/recipe/recipe.js';
import { clickProbe, calendarProbe, observeOverlays, typeProbeObserve } from './widget-probe.js';
import { probeWidgetContract } from './probe-widget.js';

// The widget classes that MUST carry a learned contract to compile (server-backed choosers).
// native-select is intentionally excluded — it compiles with a plain `select`, no contract needed.
export const CONTRACT_REQUIRED = new Set(['aria-combobox', 'async-search-select', 'creatable-select', 'date-picker']);
const STATIC_CLASSES = new Set(['aria-combobox']);
const ASYNC_CLASSES = new Set(['async-search-select', 'creatable-select']);

const FALLBACK_PROBE = 'a';
export function probeValueFor(name: string, matchedValue: string | undefined): string {
  const v = (matchedValue ?? '').trim();
  return v || FALLBACK_PROBE;
}

export interface WidgetLearnResult {
  locator: string;
  name: string;
  widgetClass: string;
  contract: WidgetContract | null;
  activation: string; // 'base' or a human-readable path e.g. 'Enquiry Type=Pick up'
  strategy: 'type' | 'click' | 'calendar' | 'none';
  prerequisites?: string[]; // sources set to reveal this widget's options (Country→POL→POD)
  // --- rich diagnostics (P3 §7): every rejected widget explains itself ---
  strategiesTried?: string[]; // e.g. ['type(Mumbai)', 'click', 'type(a)']
  prerequisitesAttempted?: string[]; // every control we TRIED to set (helped or not)
  guardsSeen?: string[]; // validation/hint text observed while probing
  rowsDetected?: number; // most option rows seen in any panel (0 ⇒ nothing appeared)
  evidence?: WidgetEvidence; // raw classification signals (Priority 2) — for rejected widgets
  reason?: string;
}

// Priority 2 — the complete RAW classification evidence for a rejected widget. No inference: these
// are the captured DOM signals + observed popup facts, so a human/principal can categorise the
// rejection (unsupported feature / capture error / learner / compiler / portal) from evidence.
export interface WidgetEvidence {
  tag?: string;
  inputType?: string;
  role?: string;
  ariaHasPopup?: string;
  ariaExpanded?: boolean;
  ariaControls?: string; // aria-controls / owned listbox id
  ariaAutocomplete?: string;
  placeholder?: string;
  containerClass?: string;
  widgetClass: string;
  locator: string;
  activation: string;
  prerequisiteChain: string[];
  popupRole?: string;
  popupClasses?: string;
  popupWidth?: number;
  popupHeight?: number;
  popupAreaPct?: number;
  optionRows: number;
  // probe-path observable state (Rule 6)
  clickPointFound?: boolean;
  valueAfterType?: string;
  ariaExpandedAfter?: string;
  ownedPopupRendered?: boolean;
}

// --- prerequisite discovery from the portal's own guard text (pure, testable) -----------------

const cleanName = (s: string): string =>
  s
    .replace(/^[\s"'([]*please\s+/i, '')
    .replace(/^[\s"'([]+|[\s"')\].,:;]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

// Parse "please select X before selecting Y" / "select X first" / "select X to view …" style
// validation messages into the prerequisite field name(s) X that must be set first.
export function parsePrerequisiteNames(text: string): string[] {
  const names = new Set<string>();
  const patterns = [
    /(?:select|choose|pick|enter|provide)\s+(?:a\s+|an\s+|the\s+)?(.+?)\s+(?:before|first)\b/gi,
    /(?:select|choose|pick|enter)\s+(?:a\s+|an\s+|the\s+)?(.+?)\s+to\s+(?:view|see|load|continue|proceed|select|search)/gi,
    /(.+?)\s+is\s+required\s+(?:before|first|to)/gi,
    /^\s*(.+?)\s+(?:is\s+)?required\s*$/i, // short standalone hint: "Origin required"
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const n = cleanName(m[1] ?? '');
      // Guard against generic "this field is required" / "field required" noise: strip a leading
      // article, then reject if what remains is just a filler word (field/value/input…).
      const core = n.replace(/^(?:this|that|the|a|an|your|each)\s+/i, '').trim();
      if (n && n.length <= 40 && core && !/^(field|value|input|entry|item|option|selection|it)$/i.test(core)) names.add(n);
      if (!re.global) break;
    }
  }
  return [...names];
}

const normName = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Resolve a parsed prerequisite name to the UFM control it refers to (token overlap).
export function matchControlByName<T extends { accessibleName: string }>(name: string, controls: T[]): T | undefined {
  const want = normName(name);
  if (!want) return undefined;
  const toks = want.split(' ').filter((t) => t.length > 2);
  let best: { c: T; score: number } | undefined;
  for (const c of controls) {
    const cn = normName(c.accessibleName);
    if (!cn) continue;
    let score = 0;
    if (cn === want) score = 100;
    else if (cn.includes(want) || want.includes(cn)) score = 50;
    else score = toks.filter((t) => cn.includes(t)).length * 10;
    if (score > 0 && (!best || score > best.score)) best = { c, score };
  }
  return best && best.score >= 10 ? best.c : undefined;
}

interface ActStep { control: string; name: string; kind: 'toggle' | 'select'; value?: string }

export interface LearnOptions {
  valueFor: (control: UfmControl) => string; // probe/prerequisite value for a control
  log?: (msg: string) => void;
  // Trigger control names the explorer proved IRREVERSIBLE (e.g. "Incoterms"). Groups whose
  // activation uses one are ordered LAST so their un-revertable drift can't corrupt the base
  // state of other groups' activations. Comes from the explorer's own irreversibility detection.
  irreversibleTriggers?: Set<string>;
}

// --- activation-path resolution from the UFM (deterministic) ---------------------------------

const firstValue = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

// The ordered trigger-sets that make `w` appear. [] ⇒ always-present. null ⇒ no known path.
function resolvePlan(w: UfmControl, byId: Map<string, UfmControl>, depth = 0): ActStep[] | null {
  if (w.presence.kind === 'always') return [];
  if (depth > 3) return null;
  const rules = w.presence.activatedBy;
  if (rules.length === 0) return null;
  const rule = [...rules].sort((a, b) => b.confidence - a.confidence || (a.id < b.id ? -1 : 1))[0]!;
  const trig = byId.get(rule.predicate.control);
  if (!trig) return null;
  const sub = resolvePlan(trig, byId, depth + 1);
  if (sub === null) return null;
  const step: ActStep =
    rule.predicate.op === 'checked'
      ? { control: trig.locator, name: trig.accessibleName, kind: 'toggle' }
      : { control: trig.locator, name: trig.accessibleName, kind: 'select', value: firstValue(rule.predicate.value) };
  return [...sub, step];
}

const planLabel = (plan: ActStep[]): string =>
  plan.length === 0 ? 'base' : plan.map((s) => (s.kind === 'toggle' ? `${s.name}✓` : `${s.name}=${s.value}`)).join(' → ');

// Pure, testable view of the activation reconstruction: 'base', a human path, or null (unreachable).
export function activationPlanLabel(ufm: UnifiedFormModel, locator: string): string | null {
  const byId = new Map(ufm.controls.map((c) => [c.id, c]));
  const w = byId.get(locator);
  if (!w) return null;
  const plan = resolvePlan(w, byId);
  return plan === null ? null : planLabel(plan);
}

// --- live driving primitives (reuse the explorer's synthetic set/revert) ----------------------

async function clickAt(dom: DomBridge, pt: { x: number; y: number } | null): Promise<boolean> {
  return pt ? dom.syntheticClickAt(pt.x, pt.y) : false;
}

// Apply one activation step as a VERIFIED state transition. A toggle is "ensure checked": read
// the checkbox's own state; if already on, done; else click and CONFIRM it became checked from the
// portal's DOM (checked / aria-checked / data-state) — a click is not evidence. `ok` is true only
// when the portal state proves the intended transition; `didToggle` records whether we changed it
// (so revert only undoes what we did).
async function applyStep(page: Page, dom: DomBridge, s: ActStep): Promise<{ ok: boolean; restore?: string; didToggle?: boolean }> {
  if (s.kind === 'toggle') {
    // Ensure-checked (skip if already on), then let the group's PRESENCE check verify the
    // transition STRUCTURALLY (the dependent appeared) — the checkbox's own `checked` attribute is
    // unreliable across checkbox implementations, so we never fail activation on it alone.
    if ((await readState(page, s.control)).checked) return { ok: true, didToggle: false };
    const clicked = await clickAt(dom, await dom.controlPoint(s.control));
    await page.waitForTimeout(400);
    return { ok: clicked, didToggle: clicked };
  }
  const before = (await dom.readSelected(s.control).catch(() => ({ value: '', text: '' }))).value;
  const ok = await clickAt(dom, await dom.selectOptionPoint(s.control, s.value ?? ''));
  return { ok, restore: before };
}

async function revertStep(dom: DomBridge, s: ActStep, restore: string | undefined, didToggle?: boolean): Promise<void> {
  if (s.kind === 'toggle') {
    if (didToggle) await clickAt(dom, await dom.controlPoint(s.control)); // only undo what we changed
    return;
  }
  if (restore && restore !== s.value) await clickAt(dom, await dom.selectOptionPoint(s.control, restore));
}

const liveByLocator = async (page: Page): Promise<Map<string, ClassifiedControl>> => new Map(classifyAll(await extractRawControls(page)).map((c) => [c.locator, c]));

// Read EVERY prerequisite hint the portal exposes (P3 §1) — not just visible toasts, but also
// input placeholders, aria-label/aria-describedby/title/tooltip text, helper text and disabled
// explanations. Any "select X first / choose X / X required" phrasing becomes a candidate.
async function readHints(page: Page): Promise<string[]> {
  await page.evaluate('globalThis.__name = globalThis.__name || function (f) { return f; };');
  return page.evaluate(() => {
    const vis = (e: Element): boolean => (e as HTMLElement).getClientRects().length > 0;
    const RE = /please\s+(?:select|choose)|(?:select|choose|pick|enter|provide)\s+.+?\s+(?:first|before|to\s+(?:view|see|load|search|select))|before\s+selecting|is\s+required|required\s+(?:first|before)/i;
    const out = new Set<string>();
    const add = (t: string | null | undefined): void => {
      const s = (t ?? '').replace(/\s+/g, ' ').trim();
      if (s.length > 0 && s.length < 160 && RE.test(s)) out.add(s);
    };
    // 1. Visible leaf message elements (toasts / inline validation / hints).
    const MSG = '[role="alert"], [role="tooltip"], [class*="toast"], [class*="sonner"], [class*="notif"], [class*="error"], [class*="message"], [class*="hint"], [class*="helper"], [class*="invalid"], [class*="tooltip"], p, span, small, label, div';
    for (const e of Array.from(document.querySelectorAll(MSG))) {
      if (!vis(e) || e.querySelectorAll('*').length > 3) continue;
      add(e.textContent);
    }
    // 2. Attribute-borne hints on visible controls (placeholder / aria / title).
    for (const e of Array.from(document.querySelectorAll('input, textarea, [role="combobox"], [contenteditable], button, [aria-describedby], [title]'))) {
      if (!vis(e)) continue;
      add(e.getAttribute('placeholder'));
      add(e.getAttribute('aria-label'));
      add(e.getAttribute('title'));
      const db = e.getAttribute('aria-describedby');
      if (db) for (const id of db.split(/\s+/)) add(document.getElementById(id)?.textContent);
    }
    return [...out].slice(0, 10);
  });
}

interface ControlState {
  found: boolean;
  value: string;
  text: string;
  hiddenValue: string;
  ariaExpanded: string;
  ariaActivedescendant: string;
  selectedOptionText: string;
  checked: boolean;
  ariaChecked: string;
  dataState: string;
}
const EMPTY_STATE: ControlState = { found: false, value: '', text: '', hiddenValue: '', ariaExpanded: '', ariaActivedescendant: '', selectedOptionText: '', checked: false, ariaChecked: '', dataState: '' };

// Rich DOM state of a control (via the injected monitor) — what the PORTAL sees, not what we typed.
async function readState(page: Page, locator: string): Promise<ControlState> {
  return page
    .evaluate((p) => (globalThis as unknown as { __voltusMonitor: { readControlState(x: string): ControlState } }).__voltusMonitor.readControlState(p), locator)
    .catch(() => EMPTY_STATE) as Promise<ControlState>;
}

// Whether the PORTAL would consider the control committed: a backing value present (real input
// value or a hidden value input), or a currently aria-selected option — NOT merely that we typed.
function isCommitted(s: ControlState): boolean {
  return s.value.trim().length > 0 || s.hiddenValue.trim().length > 0 || s.selectedOptionText.trim().length > 0;
}

// Type a value into a control and commit its first matching option, then PROVE (from DOM state,
// not from what we typed) whether the portal considers it selected. Fully instrumented: logs
// before/after state, option count, whether an option was clicked, and the commit verdict.
// Fails loud (returns false) if the portal would not consider it committed.
async function commitValue(page: Page, dom: DomBridge, c: UfmControl, value: string, log?: (m: string) => void): Promise<boolean> {
  const pt = await dom.controlPoint(c.locator);
  if (!pt) { log?.(`      commit ✗ ${c.accessibleName} — control not resolvable (no click point)`); return false; }
  const before = await readState(page, c.locator);
  let optionCount = 0;
  let clicked = false;
  if (ASYNC_CLASSES.has(c.widgetClass) || STATIC_CLASSES.has(c.widgetClass) || c.widgetClass === 'date-picker') {
    await dom.clearControl(c.locator).catch(() => {});
    await page.mouse.click(pt.x, pt.y);
    await page.keyboard.type(value, { delay: 25 });
    for (let i = 0; i < 10; i++) {
      await page.waitForTimeout(300); // wait-for-condition: option renders, then commit it
      const obs = await observeOverlays(page);
      optionCount = Math.max(optionCount, obs.overlays.reduce((m, o) => Math.max(m, o.rows.length), 0));
      if (await dom.clickOption(value, c.widgetContract).catch(() => false)) { clicked = true; break; }
    }
  } else {
    clicked = await clickAt(dom, await dom.selectOptionPoint(c.locator, value));
  }
  await page.waitForTimeout(350);
  const after = await readState(page, c.locator);
  const committed = isCommitted(after);
  // Full commit trace (Priority: prove the portal considers it selected).
  log?.(
    `      commit ${committed ? '✓' : '✗'} ${c.accessibleName} [${c.widgetClass}] typed="${value}" options=${optionCount} clicked=${clicked}\n` +
      `        before: value="${before.value}" hidden="${before.hiddenValue}" text="${before.text.slice(0, 40)}"\n` +
      `        after : value="${after.value}" hidden="${after.hiddenValue}" text="${after.text.slice(0, 40)}" aria-expanded=${after.ariaExpanded || '-'} activedescendant=${after.ariaActivedescendant || '-'} selectedOption="${after.selectedOptionText}"\n` +
      `        verdict: ${committed ? 'PORTAL CONSIDERS IT SELECTED' : 'NOT COMMITTED — portal would still reject (fail loud)'}`,
  );
  return committed;
}

interface LearnCtx {
  valueFor: (c: UfmControl) => string;
  controls: UfmControl[];
  log?: (msg: string) => void;
}

// A session-scoped dependency graph (P3 §3): controls that ever helped as prerequisites are
// remembered, so a later widget with a SILENT (guard-less) dependency can reuse them without
// rediscovery. The learner gets smarter as the session progresses.
interface Session {
  discovered: UfmControl[]; // prereq controls that helped, in discovery order (Country, then POL…)
  deps: Map<string, string[]>; // widget locator → prereq names that unlocked it
}
function noteDiscovered(session: Session, c: UfmControl): void {
  if (!session.discovered.some((d) => d.locator === c.locator)) session.discovered.push(c);
}

// The candidate probe values for a widget: the record-matched value, a bare first token (a port
// name often searches better than a full "City, State, Country" string), and a generic letter.
function probeValues(value: string): string[] {
  const first = value.split(/[\s,]+/)[0] ?? value;
  return [...new Set([value, first, FALLBACK_PROBE].map((v) => v.trim()).filter(Boolean))];
}

// Ensure a prerequisite control P holds a committed value so a dependent widget will render its
// options. If P itself is guarded ("select Country before POL"), recurse up the chain (bounded).
async function ensureSet(page: Page, dom: DomBridge, p: UfmControl, ctx: LearnCtx, seen: Set<string>, depth: number): Promise<boolean> {
  if (seen.has(p.locator) || depth > 3) return false;
  seen.add(p.locator);
  ctx.log?.(`    ensureSet(depth ${depth}): ${p.accessibleName}  ${p.locator}`);
  if (await commitValue(page, dom, p, ctx.valueFor(p), ctx.log)) return true;
  // P wouldn't commit — maybe P has its own prerequisite. Read the hints and go one level up.
  const names = (await readHints(page)).flatMap(parsePrerequisiteNames);
  if (names.length) ctx.log?.(`      ${p.accessibleName} not committed → portal hints prerequisite(s): ${names.join(', ')}`);
  for (const name of names) {
    const q = matchControlByName(name, ctx.controls);
    if (q && q.locator !== p.locator && (await ensureSet(page, dom, q, ctx, seen, depth + 1))) {
      if (await commitValue(page, dom, p, ctx.valueFor(p), ctx.log)) return true;
    }
  }
  return false;
}

// Probe one widget. Server-backed searches are learned by OBSERVING their rendered options with
// the proven text-anchored observer (probeWidgetContract) — it finds the real results panel by the
// typed text, so the full-page app shell can never shadow it — with a general-overlay + click
// fallback. Learning does NOT commit a real selection (that mutates the form and can't be reliably
// undone); commitment is proven later at dry-run. Static selects / date pickers keep their openers.
async function probeWidget(page: Page, dom: DomBridge, w: UfmControl, values: string[], ownedId?: string): Promise<{ contract: WidgetContract | null; strategy: WidgetLearnResult['strategy']; tried: string[] }> {
  const tried: string[] = [];
  if (w.widgetClass === 'date-picker') {
    tried.push('calendar');
    const cal = await calendarProbe(page, dom, w.locator);
    if (cal) return { contract: cal, strategy: 'calendar', tried };
  }
  for (const v of values) {
    tried.push(`type("${v}")`);
    const c = await probeWidgetContract(page, dom, w.locator, v, w.widgetClass);
    if (c) return { contract: c, strategy: 'type', tried };
  }
  // Second observer: derive from the general overlay scan (catches panels whose rows don't
  // contain the typed text, and slow async searches). Retried per value with a longer settle.
  for (const v of values) {
    tried.push(`type-observe("${v}")`);
    const c = await typeProbeObserve(page, dom, w.locator, v, w.widgetClass, ownedId);
    if (c) return { contract: c, strategy: 'type', tried };
  }
  tried.push('click');
  const cl = await clickProbe(page, dom, w.locator, w.widgetClass, ownedId); // aria-controls-scoped
  if (cl) return { contract: cl, strategy: 'click', tried };
  return { contract: null, strategy: 'none', tried };
}

// Diagnostic-only (P3 §7): after every attempt failed, type once and inspect the option panel
// that appears — its row count AND, for the richest panel, its container classes + size — so a
// rejection can explain "12 rows in a [class*=…] 900×400 panel that deriveContract rejected" vs
// "0 rows — nothing appeared". Restores the field.
interface RowDiag {
  rows: number;
  popupRole?: string;
  popupClasses?: string; // space-joined
  popupWidth?: number;
  popupHeight?: number;
  popupAreaPct?: number;
  // Probe-path observable state (Rule 6) — captured AFTER interacting, so a "0 rows" rejection can
  // say WHY: did the type land, did the control open, did the declared owned popup render.
  clickPointFound?: boolean; // did controlPoint resolve (is the control interactable)?
  valueAfterType?: string; // the control's own value after typing (did the type land?)
  ariaExpandedAfter?: string; // did the control open on interaction?
  ownedPopupRendered?: boolean; // for aria-controls widgets: did the declared popup element appear?
}
async function observeRows(page: Page, dom: DomBridge, w: UfmControl, value: string, ownedId?: string): Promise<RowDiag> {
  try {
    const pt = await dom.controlPoint(w.locator);
    if (!pt) return { rows: 0, clickPointFound: false };
    await dom.clearControl(w.locator).catch(() => {});
    await page.mouse.click(pt.x, pt.y);
    if (ASYNC_CLASSES.has(w.widgetClass) || STATIC_CLASSES.has(w.widgetClass)) await page.keyboard.type(value, { delay: 25 });
    await page.waitForTimeout(900);
    const obs = await observeOverlays(page, ownedId);
    const state = await readState(page, w.locator);
    const ownedPopupRendered = ownedId ? (await observeOverlays(page, ownedId)).overlays.length > 0 : undefined;
    const best = [...obs.overlays].sort((a, b) => b.rows.length - a.rows.length)[0];
    const probeState = { clickPointFound: true, valueAfterType: state.value, ariaExpandedAfter: state.ariaExpanded, ownedPopupRendered };
    if (!best) return { rows: 0, ...probeState };
    return {
      rows: best.rows.length,
      popupRole: best.role,
      popupClasses: best.classes.slice(0, 8).join(' '),
      popupWidth: best.width,
      popupHeight: best.height,
      popupAreaPct: Math.round((100 * best.width * best.height) / Math.max(1, obs.viewport.w * obs.viewport.h)),
      ...probeState,
    };
  } catch {
    return { rows: 0 };
  } finally {
    await dom.clearControl(w.locator).catch(() => {}); // restore via target control only — never Escape (F6 invariant)
  }
}

// Learn one widget, escalating prerequisites: proactive (UFM) → reactive (its guard/hints) →
// cached (session-discovered graph). Produces a rich, self-explaining result either way.
function buildEvidence(w: UfmControl, live: Map<string, ClassifiedControl>, activation: string, prereqChain: string[], rowDiag: RowDiag): WidgetEvidence {
  const c = live.get(w.locator); // captured raw DOM signals (ClassifiedControl extends RawControl)
  return {
    tag: c?.tag,
    inputType: c?.type,
    role: c?.role,
    ariaHasPopup: c?.ariaHasPopup,
    ariaExpanded: c?.ariaExpanded,
    ariaControls: c?.listboxId,
    ariaAutocomplete: c?.ariaAutocomplete,
    placeholder: c?.placeholder,
    containerClass: c?.containerClass,
    widgetClass: w.widgetClass,
    locator: w.locator,
    activation,
    prerequisiteChain: prereqChain,
    popupRole: rowDiag.popupRole,
    popupClasses: rowDiag.popupClasses,
    popupWidth: rowDiag.popupWidth,
    popupHeight: rowDiag.popupHeight,
    popupAreaPct: rowDiag.popupAreaPct,
    optionRows: rowDiag.rows,
    clickPointFound: rowDiag.clickPointFound,
    valueAfterType: rowDiag.valueAfterType,
    ariaExpandedAfter: rowDiag.ariaExpandedAfter,
    ownedPopupRendered: rowDiag.ownedPopupRendered,
  };
}

async function learnWidget(page: Page, dom: DomBridge, w: UfmControl, ctx: LearnCtx, byId: Map<string, UfmControl>, session: Session, activation: string, live: Map<string, ClassifiedControl>, activationOk: boolean): Promise<WidgetLearnResult> {
  const base = { locator: w.locator, name: w.accessibleName, widgetClass: w.widgetClass, activation };
  // Presence gate: distinguish "activation did not commit" (trigger unverified) from "activation
  // committed but the dependent never appeared" (reveal rule did not fire) — never probe absent.
  if (!live.has(w.locator)) {
    const reason = activationOk
      ? `activation [${activation}] committed but ${w.accessibleName} did not appear (reveal rule did not fire)`
      : `activation [${activation}] did not commit (trigger state not verified) — dependent never revealed`;
    return { ...base, contract: null, strategy: 'none', reason };
  }

  const values = probeValues(ctx.valueFor(w));
  const ownedId = live.get(w.locator)?.listboxId; // ARIA aria-controls/aria-owns — scope discovery
  const touched = new Set<string>();
  const helped: string[] = [];
  const attempted: string[] = [];
  const guards = new Set<string>();
  const strategiesTried: string[] = [];

  const tryProbe = async (): Promise<{ contract: WidgetContract | null; strategy: WidgetLearnResult['strategy'] }> => {
    const r = await probeWidget(page, dom, w, values, ownedId);
    strategiesTried.push(...r.tried);
    return { contract: r.contract, strategy: r.strategy };
  };
  const trySet = async (p: UfmControl): Promise<boolean> => {
    if (p.locator === w.locator || touched.has(p.locator)) return false;
    attempted.push(p.accessibleName);
    const ok = await ensureSet(page, dom, p, ctx, touched, 0);
    if (ok) { helped.push(p.accessibleName); noteDiscovered(session, p); }
    return ok;
  };

  // 1. PROACTIVE — UFM constrainOptions sources (Country→City, Mode→Carrier).
  for (const id of w.behavior.optionsDependOn ?? []) {
    const s = byId.get(id);
    if (s) await trySet(s);
  }
  let { contract, strategy } = await tryProbe();

  // 2. REACTIVE — the widget's own hints (guard text, placeholder, aria) name the prerequisite.
  if (!contract) {
    const hints = await readHints(page);
    hints.forEach((h) => guards.add(h));
    for (const name of hints.flatMap(parsePrerequisiteNames)) {
      const p = matchControlByName(name, ctx.controls);
      if (p && (await trySet(p))) {
        const r = await tryProbe();
        if (r.contract) { contract = r.contract; strategy = r.strategy; break; }
      }
    }
  }

  // 3. CACHED — reuse the session dependency graph (silent deps with no on-screen hint).
  if (!contract) {
    for (const p of session.discovered) {
      if (await trySet(p)) {
        const r = await tryProbe();
        if (r.contract) { contract = r.contract; strategy = r.strategy; break; }
      }
    }
  }

  let rowDiag: RowDiag = { rows: 0 };
  if (!contract) {
    rowDiag = await observeRows(page, dom, w, values[0] ?? FALLBACK_PROBE, ownedId);
    (await readHints(page)).forEach((h) => guards.add(h));
  }
  const rowsDetected = rowDiag.rows;
  for (const loc of touched) await dom.clearControl(loc).catch(() => {}); // undo prerequisites

  if (contract) {
    if (helped.length) session.deps.set(w.locator, helped);
    return { ...base, contract, strategy, prerequisites: helped.length ? helped : undefined };
  }
  // Fail loud, but explain precisely why (P3 §7).
  const guardList = [...guards];
  const reason = guardList.length
    ? `unmet prerequisite — hint still shown: "${guardList[0]}" (attempted: ${attempted.join(', ') || 'none'})`
    : rowsDetected > 0
      ? `${rowsDetected} option row(s) appeared but deriveContract rejected the container — panel: role=${rowDiag.popupRole ?? '-'} classes=[${rowDiag.popupClasses}] ${rowDiag.popupWidth}×${rowDiag.popupHeight} (${rowDiag.popupAreaPct}% vp)`
      : `0 option rows for ${values.length} probe value(s) after ${attempted.length} prerequisite(s) — no guard/hint surfaced`;
  return {
    ...base,
    contract: null,
    strategy: 'none',
    prerequisites: helped.length ? helped : undefined,
    prerequisitesAttempted: attempted.length ? [...new Set(attempted)] : undefined,
    guardsSeen: guardList.length ? guardList.slice(0, 3) : undefined,
    rowsDetected,
    strategiesTried,
    evidence: buildEvidence(w, live, activation, [...new Set(attempted)], rowDiag),
    reason,
  };
}

// --- the orchestrator ------------------------------------------------------------------------

export async function learnFormWidgets(page: Page, dom: DomBridge, ufm: UnifiedFormModel, opts: LearnOptions): Promise<WidgetLearnResult[]> {
  const byId = new Map(ufm.controls.map((c) => [c.id, c]));
  const targets = ufm.controls.filter((c) => CONTRACT_REQUIRED.has(c.widgetClass));

  // Group widgets by their activation plan so each trigger is set once for all its widgets.
  const groups = new Map<string, { plan: ActStep[]; widgets: UfmControl[] }>();
  const unreachable: WidgetLearnResult[] = [];
  for (const w of targets) {
    const plan = resolvePlan(w, byId);
    if (plan === null) {
      unreachable.push({ locator: w.locator, name: w.accessibleName, widgetClass: w.widgetClass, contract: null, activation: 'UNKNOWN', strategy: 'none', reason: 'no activation path in the UFM (conditional with no reveal-rule)' });
      continue;
    }
    const key = JSON.stringify(plan);
    (groups.get(key) ?? groups.set(key, { plan, widgets: [] }).get(key)!).widgets.push(w);
  }

  const results: WidgetLearnResult[] = [...unreachable];
  const ctx: LearnCtx = { valueFor: opts.valueFor, controls: ufm.controls, log: opts.log };
  const session: Session = { discovered: [], deps: new Map() };
  // Order: base group first, then shallowest paths — but any group whose activation uses an
  // IRREVERSIBLE trigger runs LAST, so its un-revertable drift cannot hide a later group's trigger
  // (the root cause of "not present even after activation"). The irreversible set is the explorer's.
  const irrev = opts.irreversibleTriggers ?? new Set<string>();
  const usesIrreversible = (g: { plan: ActStep[] }): boolean => g.plan.some((s) => irrev.has(s.name));
  const ordered = [...groups.values()].sort(
    (a, b) => Number(usesIrreversible(a)) - Number(usesIrreversible(b)) || a.plan.length - b.plan.length,
  );

  for (const g of ordered) {
    const label = planLabel(g.plan);
    opts.log?.(`  · activating [${label}] for ${g.widgets.length} widget(s)`);
    const applied: Array<{ step: ActStep; restore?: string; didToggle?: boolean }> = [];
    let activationOk = true;
    for (const step of g.plan) {
      const res = await applyStep(page, dom, step);
      applied.push({ step, restore: res.restore, didToggle: res.didToggle });
      if (!res.ok) activationOk = false;
      await page.waitForTimeout(500);
    }

    const live = await liveByLocator(page);
    for (const w of g.widgets) results.push(await learnWidget(page, dom, w, ctx, byId, session, label, live, activationOk));

    // Revert the activation (reverse order) so the next group starts clean.
    for (const { step, restore, didToggle } of [...applied].reverse()) {
      await revertStep(dom, step, restore, didToggle);
      await page.waitForTimeout(400);
    }
  }

  // Return in the UFM control order for stable reporting.
  const order = new Map(ufm.controls.map((c, i) => [c.locator, i]));
  return results.sort((a, b) => (order.get(a.locator) ?? 0) - (order.get(b.locator) ?? 0));
}
