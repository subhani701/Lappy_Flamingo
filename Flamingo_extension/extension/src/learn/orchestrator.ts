// Design-time LEARN orchestrator (§4) — the background half of the learner, the
// role runner/src/learn2.ts + explore.ts + probe-widget.ts + dry-run.ts played,
// rebuilt over the content-script bridges so it ships in the extension with no
// debug port. Pipeline:
//
//   capture → explore (F3 reveals + G3 structural rules) → classify
//   → BIND (self-schema by default; LLM column-bind only when a record schema is
//     supplied) → probe widget contracts (F6) → assemble + coverage gate
//   → dry-run fill/read-back (only when sample values exist) → POST a PROPOSAL.
//
// It NEVER submits and NEVER commits a live recipe — the proposal is queued for a
// human to ratify (§4.1 step 5, §6.3). CSV-free is the default because the fragile
// step is CSV↔form binding; self-schema derives each field key from the form's own
// fused name, so binding is identity and cannot mis-map.

import type { RawControl, IdentifiedControl, ClassifiedControl, Activation } from '../../../shared/form-model.js';
import { classifyAll, assignIds } from '../../../shared/form-model.js';
import { assembleSteps, computeCoverage, dedupeStepsByLocator, assembleRepeatGroups, type MappingResult, type CoverageReport } from '../../../shared/coverage.js';
import { deriveContract } from '../../../shared/widget-contract.js';
import { inferRules } from '../../../shared/rule-inference.js';
import { draftRecipeSchema, type DraftRecipe, type RecordField, type Verify } from '../../../shared/recipe.js';
import { selfSchemaBinding, slugField } from '../../../shared/self-schema.js';
import { runComboboxStrategy, runFillStrategy, runSelectByClickStrategy, fieldPresent, domSyntheticInput, type DomBridge } from '../../../shared/widget-strategies.js';
import { messagingDomBridge } from '../messaging/dom-bridge.js';
import { messagingLearnBridge, type LearnBridge, type FormMeta } from '../messaging/learn-bridge.js';
import { exploreStructural } from './structural.js';
import { enumerateControlInteractions, interactionKey } from '../../../shared/structural-core.js';
import type { StepResult, FillResult } from '../runtime/monitor.js';
import type { Recipe } from '../../../shared/recipe.js';

const BACKEND = 'http://localhost:4000';
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// Whole-flow tracer — streams one evidence event per pipeline step to the backend
// console (fire-and-forget, sequence-numbered) AND mirrors the human-readable line to
// the panel via onProgress. Every capture, exploration probe, binding, and dry-run
// field decision is recorded, so a failure is debuggable from the backend log alone.
export interface Tracer {
  step(phase: string, msg: string, data?: unknown, level?: 'info' | 'ok' | 'warn' | 'error'): void;
}
export function makeTracer(run: string, onProgress?: (m: string) => void): Tracer {
  let seq = 0;
  return {
    step(phase, msg, data, level = 'info') {
      seq += 1;
      onProgress?.(msg);
      // fire-and-forget — never let logging block or fail the learn run.
      void fetch(`${BACKEND}/trace`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ run, seq, phase, level, msg, data }),
      }).catch(() => undefined);
    },
  };
}
const noopTracer: Tracer = { step: () => undefined };

// The tracer's `data` payload is streamed to the backend's /trace route,
// which console.logs it verbatim (see design-time.ts) — in any real
// deployment that's shared-log-aggregation territory (journald/PM2/Docker
// logs), not a private terminal. Record values (names, phone numbers,
// addresses) must never appear there in the clear. Keeps just enough shape
// for a developer reading the trace to sanity-check "a plausible-looking
// value was present" without ever printing the value itself.
export function redactValue(value: string): string {
  if (!value) return '';
  return `[redacted, ${value.length} chars]`;
}

export type LearnMode = 'self-schema' | 'bind';

export interface LearnOptions {
  tabId: number;
  portalId: string;
  formId: string;
  csv?: string | null; // supply a record-schema adapter → 'bind' mode + sample values
  budget?: number; // structural-exploration budget
  hint?: string; // operator guidance to the AI (binding + exploration)
  missed?: string[]; // fields a previous run couldn't reach — targets for this run's exploration
  priorResults?: Array<{ id: string; ok: boolean; note?: string; value?: string }>; // last run's per-field outcome, fed to the AI
  deepExplore?: boolean; // run the expensive branch exploration (AI + structural). Default true;
  // turn OFF for a quick refine (capture + bind + dry-run only) so a re-run to fix a
  // couple of fields doesn't redo the whole form's exploration.
  signal?: { stopped: boolean }; // operator STOP — checked between every step; bails out safely
  onProgress?: (message: string) => void;
}

export interface LearnOutcome {
  ok: boolean;
  mode: LearnMode;
  proposalId?: string;
  formName?: string;
  controls?: number;
  reveals?: number;
  edges?: number;
  rules?: number;
  coverage?: { pct: number; passed: boolean; mapped: number; columns: number; missed?: string[] };
  dryRun?: { held: number; total: number; source?: string; steps?: StepResult[] } | { skipped: string };
  // Probes whose revert did not fully undo what they added (e.g. a "Load
  // More"-shaped button) — the form was left mutated. Non-fatal, but the
  // operator should know before trusting the captured field set.
  irreversible?: Array<{ trigger: string; extra: string[] }>;
  // Triggers whose reveal landed exactly at the exploration depth ceiling —
  // there may be more fields gated behind them this run never reached.
  depthCapped?: string[];
  // Fields the extension SAW inside a cross-origin iframe (see
  // messaging/frame-registry.ts's doc comment) but did not attempt to bind —
  // no per-step frame-target routing exists yet at replay time, so including
  // them in the normal bindable control set would let a column bind to a
  // field that can never actually be filled. Reported honestly here instead
  // of silently dropped (shared/coverage.ts's UnreachableCode reserves
  // 'cross-origin-frame' for when a later pass promotes these into real
  // pending/coverage entries).
  crossOriginFields?: Array<{ accessibleName: string; frameUrl: string }>;
  // Field-level validation behavior discovered WITHOUT ever clicking Submit
  // (learn/validate.ts's doc comment) — native constraint-validation
  // messages, aria-invalid, and any custom on-blur error text, per fillable
  // field. The safe alternative to a submit-and-see fuzzer: every probed
  // field is filled with one boundary/invalid value, read, then restored.
  validation?: Array<{ accessibleName: string; probedValue: string; valid: boolean; validationMessage: string; ariaInvalid: boolean; describedByText: string }>;
  error?: string;
}

// The SAME physical control's fused accessibleName can drift between two
// captures of it — proximityLabel/sectionOf resolve relative to whatever
// else is on the page at that moment, so adding a new row elsewhere can
// shift what an EARLIER row's field's name resolves to. A key that included
// accessibleName (as this used to) treated that drift as a brand-new
// control: the same locator got re-merged under a second name, which then
// collided as a "duplicate locator" at coverage time and got silently
// dropped — real fields lost to what was actually the same field discovered
// twice. A locator already exists specifically to uniquely address ONE
// control, so it alone is the correct identity key; the accessibleName
// fallback below only covers the narrow, pre-existing degenerate case of a
// control with no locator at all (locatorFor() returns '' when both name and
// role are empty), where nothing better than the name is available anyway.
const key = (c: RawControl): string => c.locator || `::${c.accessibleName}`;

type StrategyAction = 'fill' | 'select' | 'check' | 'combobox' | 'select-by-click' | 'select-many';
function widgetClassForAction(a: StrategyAction): IdentifiedControl['widgetClass'] {
  switch (a) {
    case 'combobox':
      return 'aria-combobox';
    case 'select-by-click':
      return 'button-group';
    case 'select-many':
      return 'multi-select';
    case 'check':
      return 'checkbox';
    case 'select':
      return 'native-select';
    default:
      return 'text';
  }
}

// --- F3 trigger exploration (ported from explore.ts) ------------------------
// Drive add-row / toggle affordances, diff, and tag each revealed control with the
// activation that produced it — so conditional/repeatable fields are captured, not
// silently unmapped. Reversible: toggles are flipped back; a click that opens a
// creation dialog is backed out and skipped.

interface Reveal {
  trigger: string;
  kind: string;
  revealed: string[];
}

// The extension DomBridge carries setNativeSelect (drive a <select> during learning).
export type LearnDom = DomBridge & {
  setNativeSelect(primary: string, value: string): Promise<boolean>;
  // resolve-then-click in one round trip — see monitor.ts's clickLocator().
  clickLocator(primary: string): Promise<boolean>;
};

// A reveal trigger the explorer can drive and undo, plus the activation it records.
interface RevealTrigger {
  activation: Activation;
  scopeLocator?: string; // for multi-hop scoping (the control this trigger drives)
  // Set ONLY for triggers sourced from enumerateControlInteractions() (the
  // classified checkbox/select/button-group/radio-group candidates) — the
  // exact same candidate space G3's exploreStructural() also enumerates. When
  // present, walk() records it in `probedKeys` so G3 can skip re-driving the
  // identical interaction a second time. Deliberately absent for
  // discoverTriggers()-sourced triggers (add-row/toggle buttons found by DOM
  // heuristics) — G3 never enumerates those, so there is nothing to dedupe.
  probeKey?: string;
  apply: () => Promise<boolean>;
  revert: () => Promise<void>;
}

// Drive a control to a value with the SAME action the runtime uses (so what we prove
// at learn time is what ships). Covers button-groups/tiles, radios, native selects,
// and comboboxes (open → type → pick). Returns whether it applied.
async function driveValue(c: ClassifiedControl, value: string, dom: LearnDom): Promise<boolean> {
  if (c.widgetClass === 'native-select') return dom.setNativeSelect(c.locator, value);
  if (c.widgetClass === 'button-group' || c.widgetClass === 'radio-group') {
    const p = await dom.selectOptionPoint(c.locator, value);
    if (!p) return false;
    return dom.syntheticClickAt(p.x, p.y);
  }
  // combobox / async-search / creatable: open, type, pick the matching option.
  const p = await dom.controlPoint(c.locator);
  if (!p) return false;
  await dom.clearControl(c.locator).catch(() => undefined);
  await dom.syntheticClickAt(p.x, p.y);
  await wait(150);
  await dom.syntheticType(value);
  await wait(800);
  if (await dom.clickOption(value)) return true;
  // The suggested value isn't an option — pick a real one the dropdown offers, so
  // exploring this control's branch actually selects something and can reveal fields.
  return (await dom.pickFirstOption?.()) ? true : false;
}
async function revertValue(c: ClassifiedControl, dom: LearnDom): Promise<void> {
  if (c.widgetClass === 'native-select' && c.value) {
    await dom.setNativeSelect(c.locator, c.value);
    return;
  }
  if ((c.widgetClass === 'button-group' || c.widgetClass === 'radio-group') && c.value) {
    const p = await dom.selectOptionPoint(c.locator, c.value);
    if (p) await dom.syntheticClickAt(p.x, p.y);
    return;
  }
  await dom.clearControl(c.locator).catch(() => undefined); // combobox: best-effort clear
}
function actionFor(widgetClass: string): Activation['triggerAction'] {
  if (widgetClass === 'native-select') return 'select';
  if (widgetClass === 'button-group' || widgetClass === 'radio-group') return 'select-by-click';
  return 'combobox';
}

// Ways to enter a new state from the CURRENT state: add-row / toggle buttons,
// checkboxes, segmented button-groups / tiles, and native selects. Each drives with
// the runtime action and knows how to undo itself.
async function collectTriggers(
  classified: ClassifiedControl[],
  bridge: LearnBridge,
  dom: LearnDom,
  onExcluded?: (excluded: import('../../../shared/button-safety.js').ExcludedButton[]) => void,
): Promise<RevealTrigger[]> {
  const out: RevealTrigger[] = [];

  const { triggers, excluded } = await bridge.discoverTriggers();
  if (excluded.length > 0) onExcluded?.(excluded);
  for (const t of triggers) {
    // Prefer the stable locator computed in-page (id / aria / class / role+text);
    // fall back for older captures.
    const loc = t.locator ?? (t.ariaLabel ? `css:[aria-label="${t.ariaLabel}"]` : `getByRole:button[name="${t.label}"]`);
    out.push({
      activation: { control: t.label, equals: t.kind === 'add-row' ? 'added' : 'on', kind: t.kind, triggerLocator: loc },
      apply: async () => dom.clickLocator(loc),
      revert: async () => {
        if (t.kind !== 'toggle') return; // a repeatable row is additive — keep it
        await dom.clickLocator(loc);
      },
    });
  }

  const byLoc = new Map(classified.map((c) => [c.locator, c]));
  const drivable = new Set(['checkbox', 'button-group', 'radio-group', 'native-select']);
  for (const it of enumerateControlInteractions(classified).filter((i) => drivable.has(byLoc.get(i.locator)?.widgetClass ?? ''))) {
    const c = byLoc.get(it.locator)!;
    const activation: Activation =
      it.kind === 'toggle'
        ? { control: it.label, equals: 'checked', kind: 'check', triggerLocator: it.locator }
        : { control: it.label, equals: it.value ?? '', kind: 'select-value', triggerLocator: it.locator, triggerAction: actionFor(c.widgetClass), value: it.value };
    out.push({
      activation,
      scopeLocator: it.locator,
      probeKey: interactionKey(it.locator, it.value),
      apply: async () => (it.kind === 'toggle' ? drivToggle(it.locator, dom) : driveValue(c, it.value ?? '', dom)),
      revert: async () => {
        if (it.kind === 'toggle') {
          await drivToggle(it.locator, dom);
        } else {
          await revertValue(c, dom);
        }
      },
    });
  }
  return out;
}
async function drivToggle(locator: string, dom: LearnDom): Promise<boolean> {
  return dom.clickLocator(locator);
}

// F4c — a custom dropdown trigger with NO ARIA markup at all (a bare styled
// <div>/<span>, no role, no aria-haspopup) is invisible to capture.ts's
// static SELECTOR — nothing there can find it up front. Rather than add a
// speculative "any clickable div" heuristic (the exact shape of guess that
// mis-clustered a dropdown trigger into a button-group in this project's own
// history), this registers the trigger ONLY after real evidence: the
// "generic button probe" in walk() already safely clicks every non-
// destructive candidate and reverts it; if THAT click opened a real
// dropdown/suggestion panel (bridge.optionPanelOpen(), a pure observation —
// see runtime/widgets/dropdown/option-panels.ts's hasOpenOptionPanel), we
// now know — not guess — that this element is a combobox trigger.
//
// `role: 'combobox'` below is likewise evidence, not an assumption: the
// classifier's `listy` check in shared/form-model.ts routes on it, so this
// control flows through the exact same binding → F6 contract-probing →
// assembly path as any other combobox — no new classification rule needed.
function registerDiscoveredCombobox(tr: RevealTrigger, merged: Map<string, RawControl>, parentPath: Activation[]): void {
  const loc = tr.activation.triggerLocator;
  if (!loc) return;
  const control: RawControl = {
    tag: 'div',
    role: 'combobox',
    accessibleName: tr.activation.control,
    locator: loc,
    ariaHasPopup: 'listbox',
    ...(parentPath.length > 0 ? { activationPath: parentPath } : {}),
  };
  const k = key(control);
  if (!merged.has(k)) merged.set(k, control);
}

// A form is a STATE MACHINE with branches — one form is filled many ways because
// different records take different paths. This explorer walks those paths and LOOPS
// until it stops finding anything new:
//   1. mechanical multi-hop walk (add-row / checkbox / button-group / select), then
//   2. AI-guided rounds — ask the model which control+value most likely reveals the
//      still-missing fields, drive it, capture, repeat — until a round reveals
//      nothing new (dry) or the budget is spent.
// Reversible, budgeted, backs out of creation dialogs, never submits. It reports the
// TRUE reachable set — it does not fabricate coverage it could not reach.
export async function exploreReveals(
  bridge: LearnBridge,
  dom: LearnDom,
  opts: { budget: number; maxDepth?: number; targetColumns?: string[]; hint?: string; signal?: { stopped: boolean }; log?: (m: string) => void },
): Promise<{ controls: RawControl[]; reveals: Reveal[]; aborted?: string; irreversible?: Array<{ trigger: string; extra: string[] }>; depthCapped?: string[]; probedKeys: Set<string> }> {
  // Real evidence (a "Create Contact" form's add-email/add-phone/add-social
  // branches nesting 4 hops deep — add-email → add-phone → add-social →
  // country-code select → country search) showed 2 was too shallow for an
  // ordinary, non-exotic repeatable-section form: 7 triggers hit the
  // ceiling with more behind them. Still bounded by the SAME attempts
  // budget below — this only lets more hops be attempted within it, not a
  // separate unbounded search.
  const maxDepth = opts.maxDepth ?? 4;
  const budget = opts.budget;
  const log = opts.log ?? ((): void => undefined);
  // discoverTriggers() re-scans the DOM on every walk() call, so the same
  // excluded button can recur across depth levels — dedupe by label+reason
  // so the panel gets one clear line per distinct exclusion, not a repeat log.
  const loggedExclusions = new Set<string>();
  const logExclusions = (excluded: import('../../../shared/button-safety.js').ExcludedButton[]): void => {
    for (const ex of excluded) {
      const k = `${ex.label}::${ex.reason}`;
      if (loggedExclusions.has(k)) continue;
      loggedExclusions.add(k);
      log(`⊘ excluded "${ex.label}" from exploration — ${ex.reason}`);
    }
  };
  const base = await bridge.extractControls();
  const seen = new Set(base.map(key));
  const merged = new Map<string, RawControl>(base.map((c) => [key(c), c]));
  const reveals: Reveal[] = [];
  const irreversible: Array<{ trigger: string; extra: string[] }> = [];
  // Triggers whose reveal landed exactly at the depth ceiling — there could be
  // more fields behind them that this run never got to probe. See UnreachableCode
  // ('depth-exceeded') in shared/coverage.ts for why this is tracked as a
  // distinct, first-class signal rather than silence.
  const depthCapped: string[] = [];
  // Every (locator, value) pair F3 has already driven+reverted, from the
  // enumerateControlInteractions()-sourced trigger source ONLY (see
  // RevealTrigger.probeKey's comment) — handed to G3 (exploreStructural) so
  // it doesn't re-drive the identical interaction a second time.
  const probedKeys = new Set<string>();
  // An add-row trigger's button never disappears after being clicked (it's
  // additive, not a toggle) — so it keeps getting rediscovered by
  // collectTriggers() at every depth level AND from every sibling branch of
  // the walk tree. The existing parentPath check only blocks re-clicking a
  // trigger within its OWN ancestor chain, not across siblings or the outer
  // loop, so the same "Add Email"/"Add Phone"/"Add Social" button was being
  // clicked repeatedly — each click adds another empty row (since revert()
  // is a deliberate no-op for add-row) with no new field SHAPE to show for
  // it (a repeatable row's fields are structurally identical every time;
  // its actual data rows are handled separately by detectRepeatGroups() at
  // the end of learnForm). Confirmed live: the operator watched the same
  // add buttons fire and the same rows get re-checked over and over.
  // One click per add-row locator, for the whole run, is enough to prove
  // the shape — track it globally instead of per-branch.
  const clickedAddRow = new Set<string>();
  let attempts = 0;
  let aborted: string | undefined;

  // Form-alive guard — redesigned around two failures the old count-only,
  // static-baseline check could not see:
  //   1. NAVIGATION: a probe that tears down the content script (a real page
  //      navigation) used to make bridge.extractControls() REJECT, which
  //      propagated into the generic per-trigger `catch { skip }` below and
  //      was silently swallowed — `aborted` never got set, and the operator
  //      was never told exploration had derailed. Using the non-rejecting
  //      *Checked bridge methods here closes that hole: a torn-down script
  //      resolves with `navigated: true` instead of throwing, so it can never
  //      be mistaken for an ordinary "this trigger did nothing" skip.
  //   2. A STALE, GROWING baseline: comparing every probe's result against the
  //      run's very first snapshot means the floor never rises as exploration
  //      reveals more fields, so a large simultaneous gain+loss on a growing
  //      form can still read as "healthy". Comparing against the snapshot
  //      taken immediately before THIS probe — and by SET, not just count —
  //      catches that, and also lets an abort message name the actual
  //      locators that vanished, not just say "the count dropped".
  type CollapseCheck = { kind: 'ok' } | { kind: 'collapsed'; missing: string[] } | { kind: 'navigated' };
  const checkCollapse = (beforeLocators: Set<string>, afterControls: RawControl[], navigated: boolean): CollapseCheck => {
    if (navigated) return { kind: 'navigated' };
    const afterLocators = new Set(afterControls.map((c) => c.locator));
    const missing = [...beforeLocators].filter((l) => !afterLocators.has(l));
    const floor = Math.max(2, Math.floor(beforeLocators.size * 0.5));
    if (beforeLocators.size - missing.length < floor) return { kind: 'collapsed', missing };
    return { kind: 'ok' };
  };

  type DialogCheck = 'ok' | 'opened' | 'navigated';
  const backOutIfDialog = async (before: number): Promise<DialogCheck> => {
    const { value: count, navigated } = await bridge.visibleDialogCountChecked();
    if (navigated) return 'navigated';
    if (count <= before) return 'ok';
    for (const name of ['Cancel', 'Close', 'Discard']) {
      const c = await dom.controlPoint(`getByRole:button[name="${name}"]`);
      if (c) {
        await dom.syntheticClickAt(c.x, c.y);
        break;
      }
    }
    await wait(300);
    return 'opened';
  };

  // Folds the newly-revealed-fields diff into an ALREADY-FETCHED control list
  // (the same read checkCollapse just used) rather than issuing its own
  // extractControls() call — the collapse check and the reveal diff need the
  // exact same "what's on the page right now" snapshot, so fetching it twice
  // would be pure waste.
  const captureFrom = (afterControls: RawControl[], path: Activation[], label: string, kind: string): RawControl[] => {
    const revealed = afterControls.filter((c) => !seen.has(key(c)));
    if (revealed.length === 0) return [];
    reveals.push({ trigger: label, kind, revealed: revealed.map((c) => c.accessibleName) });
    for (const c of revealed) {
      const k = key(c);
      if (!merged.has(k)) merged.set(k, { ...c, activationPath: path });
      seen.add(k);
    }
    return revealed;
  };

  const walk = async (parentPath: Activation[], depth: number, scopeToRevealed?: Set<string>): Promise<void> => {
    if (depth > maxDepth || attempts >= budget || opts.signal?.stopped || aborted) return;
    const classified = classifyAll(await bridge.extractControls());
    const triggers = await collectTriggers(classified, bridge, dom, logExclusions);
    for (const tr of triggers) {
      if (attempts >= budget || opts.signal?.stopped || aborted) break;
      if (parentPath.some((a) => a.triggerLocator === tr.activation.triggerLocator && a.value === tr.activation.value)) continue;
      if (scopeToRevealed && tr.scopeLocator && !scopeToRevealed.has(tr.scopeLocator)) continue;
      if (tr.activation.kind === 'add-row' && tr.activation.triggerLocator && clickedAddRow.has(tr.activation.triggerLocator)) continue;
      attempts++;
      if (tr.probeKey) probedKeys.add(tr.probeKey);
      const dialogsBefore = await bridge.visibleDialogCount();
      // The "before" snapshot this specific probe is judged against — NOT the
      // run's original baseline (see the comment on checkCollapse above).
      const beforeLocators = new Set((await bridge.extractControls()).map((c) => c.locator));
      let clicked = false;
      try {
        clicked = await tr.apply();
        if (!clicked) continue;
        if (tr.activation.kind === 'add-row' && tr.activation.triggerLocator) clickedAddRow.add(tr.activation.triggerLocator);
        await wait(600);
        const dialogResult = await backOutIfDialog(dialogsBefore);
        if (dialogResult === 'navigated') {
          aborted = `probe "${tr.activation.control}" (${tr.activation.triggerLocator ?? '?'}) navigated away from the form`;
          opts.log?.(`✗ ${aborted}`);
          return;
        }
        if (dialogResult === 'opened') continue;
        // EVIDENCE-BASED SAFETY: did this probe close/navigate the form, or
        // shrink the control set past the floor? Say which one and abort (a
        // dead/collapsed form can't be reverted or explored further).
        const { value: afterControls, navigated } = await bridge.extractControlsChecked();
        const check = checkCollapse(beforeLocators, afterControls, navigated);
        if (check.kind === 'navigated') {
          aborted = `probe "${tr.activation.control}" (${tr.activation.triggerLocator ?? '?'}) navigated away from the form`;
          opts.log?.(`✗ ${aborted}`);
          return;
        }
        if (check.kind === 'collapsed') {
          aborted = `probe "${tr.activation.control}" (${tr.activation.triggerLocator ?? '?'}) collapsed the form — likely a close/navigate button (lost: ${check.missing.slice(0, 5).join(', ')}${check.missing.length > 5 ? ', …' : ''})`;
          opts.log?.(`✗ ${aborted}`);
          return;
        }
        const path = [...parentPath, tr.activation];
        const revealed = captureFrom(afterControls, path, tr.activation.control, tr.activation.kind);
        // F4c — see registerDiscoveredCombobox's own comment. Scoped to the
        // "generic button probe" source specifically (no scopeLocator — that
        // field is only set for the OTHER trigger source, already-classified
        // checkbox/select/button-group controls, which a native <select>'s
        // own OS-rendered popup would never trip this DOM-based check for
        // anyway) and to 'toggle' kind (the probe always tags its candidates
        // this way — never 'add-row', which is a different, unrelated affordance).
        if (tr.scopeLocator === undefined && tr.activation.kind === 'toggle' && (await bridge.optionPanelOpen())) {
          registerDiscoveredCombobox(tr, merged, parentPath);
          opts.log?.(`✓ "${tr.activation.control}" opened a dropdown on click — registered as a combobox trigger`);
        }
        if (revealed.length > 0) {
          if (depth < maxDepth) {
            await walk(path, depth + 1, new Set(revealed.map((c) => c.locator)));
          } else {
            // We hit the depth ceiling exactly where there was more to find —
            // fields revealed at max depth may themselves gate further fields
            // we never got to probe. Today this case produced NO signal at
            // all (the deeper field just silently never appears anywhere);
            // this at least tells the operator WHERE to look and that
            // raising the exploration depth/budget might reach more.
            depthCapped.push(tr.activation.control);
            opts.log?.(`⚠ "${tr.activation.control}" revealed fields at the exploration depth limit — there may be more behind them (increase depth and re-learn to check)`);
          }
        }
      } catch {
        /* skip */
      } finally {
        try {
          if (clicked) {
            await tr.revert();
            // An 'add-row' trigger's revert() is a deliberate no-op (see its
            // own comment: "a repeatable row is additive — keep it") — so the
            // integrity check below would ALWAYS find the new row still
            // there and flag it as "did not fully revert", on every single
            // add-row click, drowning out the genuinely rare "Load More"-
            // shaped case this check exists for. Only run it for a trigger
            // that actually attempted to undo itself.
            if (tr.activation.kind !== 'add-row') {
              await wait(300);
              // Post-revert integrity check: a "Load More"-shaped button's
              // "revert" (clicking it again) can load MORE content instead of
              // undoing anything — the collapse guard above only ever watches
              // for shrinkage, never this kind of unexpected growth. Recorded,
              // not fatal: the run continues, but the operator sees exactly
              // which probe left the form in a mutated state.
              const { value: afterRevert, navigated: navAfterRevert } = await bridge.extractControlsChecked();
              if (!navAfterRevert) {
                const afterLocators = new Set(afterRevert.map((c) => c.locator));
                const extra = [...afterLocators].filter((l) => !beforeLocators.has(l));
                if (extra.length > 0) {
                  irreversible.push({ trigger: tr.activation.control, extra });
                  opts.log?.(`⚠ "${tr.activation.control}" did not fully revert — ${extra.length} extra control(s) remain (e.g. a "Load More"-style button)`);
                }
              }
            }
          }
        } catch {
          /* best-effort */
        }
      }
    }
  };

  // 1. Deterministic multi-hop exploration.
  await walk([], 1);

  // 2. AI-guided rounds — talk to the model to reach what mechanics missed. Loops
  //    until a round adds nothing new, the model has no more ideas, or budget ends.
  const tried = new Set<string>();
  const SELECTORY = new Set(['button-group', 'radio-group', 'native-select', 'aria-combobox', 'async-search-select', 'creatable-select']);
  for (let round = 0; round < 4 && attempts < budget && !opts.signal?.stopped && !aborted; round++) {
    const current = classifyAll(await bridge.extractControls());
    // Send the WHOLE captured context — every control, not just selectors — so the
    // model can reason about where the missing fields live. It still only acts on
    // option-bearing controls (validated server-side). Break only if nothing on the
    // form can be driven to reveal more.
    const controlsForAI = current.map((c) => ({ locator: c.locator, label: c.accessibleName, widgetClass: c.widgetClass, ...(c.options?.length ? { options: c.options } : {}) }));
    if (!current.some((c) => SELECTORY.has(c.widgetClass))) break;
    const revealSummary = reveals.map((r) => `${r.trigger} → ${r.revealed.slice(0, 8).join(', ')}`);
    let suggestions: Array<{ locator: string; value: string; reason: string }> = [];
    try {
      const reply = (await postJson(`${BACKEND}/explore-suggest`, {
        controls: controlsForAI,
        unmatched: opts.targetColumns ?? [],
        tried: [...tried],
        reveals: revealSummary,
        hint: opts.hint,
      })) as {
        ok: boolean;
        suggestions?: Array<{ locator: string; value: string; reason: string }>;
      };
      suggestions = reply.suggestions ?? [];
    } catch {
      break; // backend/model unavailable — stop AI rounds, keep what we have
    }
    const fresh = suggestions.filter((s) => !tried.has(`${s.locator}::${s.value}`));
    if (fresh.length === 0) break;
    const byLoc = new Map(current.map((c) => [c.locator, c]));
    let newAny = false;
    for (const s of fresh) {
      if (attempts >= budget || opts.signal?.stopped) break;
      tried.add(`${s.locator}::${s.value}`);
      const c = byLoc.get(s.locator);
      if (!c) continue;
      attempts++;
      const dialogsBefore = await bridge.visibleDialogCount();
      const beforeLocators = new Set((await bridge.extractControls()).map((cc) => cc.locator));
      let applied = false;
      try {
        applied = await driveValue(c, s.value, dom);
        if (!applied) continue;
        await wait(700);
        const dialogResult = await backOutIfDialog(dialogsBefore);
        if (dialogResult === 'navigated') {
          aborted = `AI probe "${c.accessibleName}" = "${s.value}" navigated away from the form`;
          opts.log?.(`✗ ${aborted}`);
          break;
        }
        if (dialogResult === 'opened') continue;
        const { value: afterControls, navigated } = await bridge.extractControlsChecked();
        const check = checkCollapse(beforeLocators, afterControls, navigated);
        if (check.kind === 'navigated') {
          aborted = `AI probe "${c.accessibleName}" = "${s.value}" navigated away from the form`;
          opts.log?.(`✗ ${aborted}`);
          break;
        }
        if (check.kind === 'collapsed') {
          aborted = `AI probe "${c.accessibleName}" = "${s.value}" collapsed the form (lost: ${check.missing.slice(0, 5).join(', ')}${check.missing.length > 5 ? ', …' : ''})`;
          opts.log?.(`✗ ${aborted}`);
          break;
        }
        const act: Activation = { control: c.accessibleName, equals: s.value, kind: 'select-value', triggerLocator: c.locator, triggerAction: actionFor(c.widgetClass), value: s.value };
        const revealed = captureFrom(afterControls, [act], c.accessibleName, 'ai-reveal');
        if (revealed.length > 0) {
          newAny = true;
          log(`AI explored ${c.accessibleName} = "${s.value}" → revealed ${revealed.length} field(s)`);
        }
      } catch {
        /* skip */
      } finally {
        try {
          if (applied) {
            await revertValue(c, dom);
            await wait(300);
            const { value: afterRevert, navigated: navAfterRevert } = await bridge.extractControlsChecked();
            if (!navAfterRevert) {
              const afterLocators = new Set(afterRevert.map((cc) => cc.locator));
              const extra = [...afterLocators].filter((l) => !beforeLocators.has(l));
              if (extra.length > 0) {
                irreversible.push({ trigger: c.accessibleName, extra });
                opts.log?.(`⚠ "${c.accessibleName}" did not fully revert — ${extra.length} extra control(s) remain`);
              }
            }
          }
        } catch {
          /* best-effort */
        }
      }
    }
    if (!newAny) break; // dry — the AI round found nothing new
  }

  return {
    controls: [...merged.values()],
    reveals,
    ...(aborted ? { aborted } : {}),
    ...(irreversible.length > 0 ? { irreversible } : {}),
    ...(depthCapped.length > 0 ? { depthCapped } : {}),
    probedKeys,
  };
}

// --- binding ----------------------------------------------------------------

async function postJson(url: string, body: unknown): Promise<unknown> {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${url} → ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r.json();
}
async function getJson(url: string): Promise<unknown> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} → ${r.status}`);
  return r.json();
}

// LLM column-bind (only when a record schema is supplied) — the ONE AI step. The
// key stays on the backend (§9.1).
async function llmBinding(controls: IdentifiedControl[], schema: RecordField[], hint?: string): Promise<MappingResult> {
  const reply = (await postJson(`${BACKEND}/map-model`, { controls, recordSchema: schema, hint })) as {
    ok: boolean;
    mapping?: MappingResult;
    error?: string;
  };
  if (!reply.ok || !reply.mapping) throw new Error(`map-model failed: ${reply.error ?? 'no mapping'}`);
  return reply.mapping;
}

// --- F6 widget-contract probing ---------------------------------------------

async function probeContracts(
  controls: IdentifiedControl[],
  mapping: MappingResult,
  sampleRecord: Record<string, string> | null,
  bridge: LearnBridge,
  dom: DomBridge,
  log: (m: string) => void,
): Promise<void> {
  const byId = new Map(controls.map((c) => [c.id, c]));
  const combos = mapping.mappings.filter((m) => byId.get(m.controlId)?.strategy.action === 'combobox');
  if (combos.length === 0) return;
  log(`Probing ${combos.length} combobox widget(s) for interaction contracts (F6)…`);
  for (const m of combos) {
    const c = byId.get(m.controlId)!;
    // A probe value: the record's value if we have one, else a known option, else a
    // short token that surfaces the results list without committing.
    const value = (sampleRecord?.[m.column] ?? c.options?.[0] ?? (c.accessibleName.split(/\s+/)[0] || 'a')).toString();
    const pt = await dom.controlPoint(c.locator);
    if (!pt || !value.trim()) continue;
    try {
      await dom.clearControl(c.locator);
      await dom.syntheticClickAt(pt.x, pt.y);
      await wait(150);
      await dom.syntheticType(value);
      await wait(1000);
      const obs = await bridge.probeObserve(value);
      const contract = deriveContract(obs);
      if (contract) {
        c.widgetContract = contract;
        log(`  ✓ ${c.accessibleName}: ${contract.optionContainer}${contract.optionRow ? ' › ' + contract.optionRow : ''} (${contract.commit})`);
      }
      // Use a REAL option the dropdown actually offers. Comboboxes often expose no
      // static options at capture (the list renders on open), so the AI/fallback
      // value may not match and nothing selects. The probe just opened the list —
      // read the options it showed and, if our value isn't one of them, adopt the
      // first real option so the dry-run picks an existing value.
      const observed = obs.overlays
        .flatMap((o) => o.rows.map((r) => r.text.trim()))
        .filter((t) => t.length > 0 && t.length < 60 && !/^(no results?|loading|select|choose)\b/i.test(t));
      if (sampleRecord && observed.length > 0) {
        const cur = value.trim().toLowerCase();
        const matches = cur.length > 0 && observed.some((o) => o.toLowerCase().includes(cur) || cur.includes(o.toLowerCase()));
        if (!matches) {
          sampleRecord[m.column] = observed[0]!;
          log(`  · ${c.accessibleName}: using real option "${observed[0]}" (typed value didn't match an option)`);
        }
      }
    } catch {
      /* best-effort — runtime falls back to heuristics */
    } finally {
      await dom.clearControl(c.locator).catch(() => undefined);
    }
  }
}

// --- dry-run fill + read-back (only when sample values exist) ---------------

export async function dryFillDraft(
  draft: DraftRecipe,
  record: Record<string, string>,
  tabId: number,
  dom: DomBridge & {
    dismissOverlays?: () => Promise<boolean>;
    dialogCount?: () => Promise<number>;
    closeStrayDialog?: (protectSelector?: string) => Promise<boolean>;
  },
  tr: Tracer = noopTracer,
  signal?: { stopped: boolean },
): Promise<{ held: number; total: number; steps: StepResult[] }> {
  // Start clean: close any stray dropdown/popover a prior probe left open, so it
  // can't occlude the form and make every field "not found" (the stuck-dropdown
  // cascade). Safe — clicks a neutral point inside the modal, never Escape.
  if (dom.dismissOverlays) await dom.dismissOverlays().catch(() => undefined);
  // Baseline of open dialogs — the target form itself may be a modal. If a step
  // later opens a NEW dialog (a "+ Create …" creation form), we close it back to
  // this baseline and carry on with the remaining fields.
  const baseDialogs = dom.dialogCount ? await dom.dialogCount().catch(() => 0) : 0;
  const recoverStrayDialog = async (): Promise<boolean> => {
    if (!dom.dialogCount || !dom.closeStrayDialog) return false;
    let closedAny = false;
    for (let i = 0; i < 3; i++) {
      if ((await dom.dialogCount().catch(() => baseDialogs)) <= baseDialogs) break;
      // Pass the form's ready-selector so it NEVER closes the form's own dialog.
      const closed = await dom.closeStrayDialog(draft.readySelector).catch(() => false);
      if (!closed) break;
      closedAny = true;
      await wait(300);
    }
    return closedAny;
  };
  // Native fields + activation clicks via the shared monitor (dryRun: fills, never submits).
  const fill = (await sendToTab(tabId, { type: 'RUN', recipe: draft as unknown as Recipe, record, dryRun: true })) as FillResult | null;
  const steps: StepResult[] = fill?.steps ?? [];
  const valueSteps = draft.steps.filter((s) => s.action === 'combobox' || s.action === 'fill' || s.action === 'select-by-click');
  for (const step of valueSteps) {
    if (signal?.stopped) {
      tr.step('dry-run', 'stopped by operator — halting fill', undefined, 'warn');
      break;
    }
    const value = step.activateWith ?? (step.bindsTo ? String(record[step.bindsTo] ?? '') : '');
    // Evidence: does the locator resolve at all right now, and to what?
    let resolved = await dom.controlPoint(step.locator.primary);
    // A prior step may have opened a stray CREATION dialog (a "+ Create …" pick) that
    // now scopes the form away — close it and re-resolve before giving up.
    if (!resolved && (await recoverStrayDialog())) {
      await wait(200);
      resolved = await dom.controlPoint(step.locator.primary);
      if (resolved) tr.step('dry-run', `recovered ${step.id} after closing a stray dialog`, { locator: step.locator.primary }, 'warn');
    }
    // If it still doesn't resolve, a stray overlay may be covering it — dismiss and
    // retry once (recovers the dropdown-cascade instead of losing the rest).
    if (!resolved && dom.dismissOverlays && (await dom.dismissOverlays().catch(() => false))) {
      await wait(200);
      resolved = await dom.controlPoint(step.locator.primary);
      if (resolved) tr.step('dry-run', `recovered ${step.id} after dismissing a stray overlay`, { locator: step.locator.primary }, 'warn');
    }
    if (step.required === false && !step.activateWith && !(await fieldPresent(dom, step.locator.primary, wait))) {
      tr.step('dry-run', `skip ${step.id} — conditional field not present`, { locator: step.locator.primary }, 'warn');
      continue;
    }
    tr.step('dry-run', `fill ${step.id}`, { action: step.action, value: redactValue(value), locator: step.locator.primary, resolved: resolved !== null });
    // Design-time: if the fake/AI value isn't an offered option, pick a real one the
    // dropdown suggests — so the dry-run selects an actual value, never a guess.
    const io = { input: domSyntheticInput(dom), dom, wait, pickAnyOnMiss: true };
    const r =
      step.action === 'combobox'
        ? await runComboboxStrategy(step, value, io)
        : step.action === 'select-by-click'
          ? await runSelectByClickStrategy(step, value, io)
          : await runFillStrategy(step, value, io);
    const merged: StepResult = { id: step.id, action: step.action, ok: r.ok, value: r.ok ? r.actual || value : undefined, note: r.ok ? undefined : r.note };
    tr.step('dry-run', `→ ${step.id} ${r.ok ? 'held' : 'MISS'}`, { attempted: redactValue(value), actual: redactValue(r.actual), note: r.note }, r.ok ? 'ok' : 'error');
    const i = steps.findIndex((s) => s.id === step.id);
    if (i >= 0) steps[i] = merged;
    else steps.push(merged);
    // If this step opened a stray creation dialog, close it now so the next field
    // starts from the real form (don't wait for the next field to fail first).
    if (await recoverStrayDialog()) tr.step('dry-run', `closed a stray dialog opened by ${step.id}`, undefined, 'warn');
  }
  const held = steps.filter((s) => s.ok).length;
  return { held, total: steps.length, steps };
}

function sendToTab(tabId: number, message: unknown): Promise<unknown> {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, message, (reply: unknown) => {
      if (chrome.runtime.lastError) return resolve(null);
      resolve(reply);
    });
  });
}

// --- the pipeline -----------------------------------------------------------

export async function learnForm(opts: LearnOptions): Promise<LearnOutcome> {
  const { tabId, portalId, formId } = opts;
  const runId = `${portalId}/${formId}@${tabId}`;
  const tr = makeTracer(runId, opts.onProgress);
  // `log` mirrors to the panel (via the tracer's onProgress) without a backend event —
  // used for chatty lines; `tr.step(...)` is for evidence that belongs in the trace.
  const log = (m: string): void => opts.onProgress?.(m);
  const bridge = messagingLearnBridge(tabId);
  const dom = messagingDomBridge(tabId);
  const mode: LearnMode = opts.csv ? 'bind' : 'self-schema';
  const deepExplore = opts.deepExplore !== false; // default ON; a refine run turns it OFF
  const stopped = (): boolean => opts.signal?.stopped === true;
  const stopOutcome: LearnOutcome = { ok: false, mode, error: 'Stopped by operator' };
  tr.step('start', `learn ${portalId}/${formId} (${mode})`, { hint: opts.hint ?? null, csv: opts.csv ?? null });

  // A record schema is optional (bind mode / dry-run values). Fetch if requested.
  let recordSchema: RecordField[] | null = null;
  let sampleRecord: Record<string, string> | null = null;
  if (opts.csv) {
    try {
      const rs = (await getJson(`${BACKEND}/record-schema/${portalId}/${formId}?csv=${encodeURIComponent(opts.csv)}`)) as {
        schema: RecordField[];
        sampleRecord: Record<string, string>;
      };
      recordSchema = rs.schema;
      sampleRecord = rs.sampleRecord;
    } catch (error) {
      return { ok: false, mode, error: `record schema fetch failed: ${error instanceof Error ? error.message : String(error)}` };
    }
  }

  // 0. Login-wall / form-present guard (§10.2 session longevity). If the form isn't
  //    on the page, stop cleanly instead of learning an empty shell.
  let meta: FormMeta;
  try {
    meta = await bridge.formMeta();
  } catch {
    return { ok: false, mode, error: 'The page did not respond — is the form open in this tab (and logged in)?' };
  }

  // 1. Capture. Deep mode also EXPLORES reachable states (drives branch selectors,
  //    +buttons, checkboxes to reveal conditional fields) — the expensive, form-
  //    mutating, AI-assisted part. A quick refine run captures the current state ONLY,
  //    so re-running to fix a couple of fields doesn't redo the whole form's search.
  let explored: { controls: RawControl[]; reveals: Reveal[]; aborted?: string; irreversible?: Array<{ trigger: string; extra: string[] }>; depthCapped?: string[]; probedKeys?: Set<string> };
  try {
    if (deepExplore) {
      log('Capturing the form and exploring its reachable states…');
      explored = await exploreReveals(bridge, dom, {
        budget: opts.budget ?? 60,
        targetColumns: [...(recordSchema?.map((f) => f.field) ?? []), ...(opts.missed ?? [])],
        hint: opts.hint,
        signal: opts.signal,
        log,
      });
    } else {
      log('Quick capture (no exploration) — refining the current form state…');
      explored = { controls: await bridge.extractControls(), reveals: [] };
    }
  } catch (error) {
    return { ok: false, mode, error: `capture failed: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (stopped()) return stopOutcome;
  // Exploration detected the form closing/navigating — surface WHY immediately and
  // stop, rather than binding/dry-running a dead form.
  if (explored.aborted) {
    tr.step('capture', `aborted — ${explored.aborted}`, undefined, 'error');
    return { ok: false, mode, error: `Exploration stopped: ${explored.aborted}. Reopen the form fresh; if this button keeps closing the form, tell me its label and I'll exclude it.` };
  }
  if (explored.controls.length === 0) {
    return { ok: false, mode, error: 'No form controls found — is the form open and logged in?' };
  }
  if (explored.irreversible && explored.irreversible.length > 0) {
    tr.step(
      'capture',
      `${explored.irreversible.length} probe(s) did not fully revert — form left mutated (see irreversible list)`,
      { irreversible: explored.irreversible },
      'warn',
    );
  }
  if (explored.depthCapped && explored.depthCapped.length > 0) {
    tr.step(
      'capture',
      `${explored.depthCapped.length} trigger(s) revealed fields at the depth ceiling — there may be more behind them`,
      { depthCapped: explored.depthCapped },
      'warn',
    );
  }
  const controls = assignIds(classifyAll(explored.controls));
  tr.step('capture', `captured ${controls.length} controls, ${explored.reveals.length} reveal(s)`, {
    heading: meta.heading,
    controls: controls.map((c) => ({ name: c.accessibleName, widget: c.widgetClass, action: c.strategy.action, locator: c.locator })),
  });

  // 1e. Repeat groups (line-item tables) — detected structurally at capture
  // time (capture.ts's detectRepeatGroups(), which already claimed these
  // fields out of `explored.controls` above, so they never ALSO show up as
  // flat controls). Called ONCE, against the final settled control set —
  // not on every intermediate probe during exploration. Best-effort: a
  // failure here degrades to "no repeat groups", never fails the whole learn.
  let repeatGroups: DraftRecipe['repeatGroups'] = [];
  try {
    const detected = await bridge.detectRepeatGroups();
    if (detected.length > 0) {
      const assembled = assembleRepeatGroups(detected, { recordColumns: recordSchema?.map((f) => f.field) });
      repeatGroups = assembled.repeatGroups;
      tr.step(
        'capture',
        `${assembled.repeatGroups.length} repeat group(s) assembled from ${detected.length} detected` +
          (assembled.skipped.length > 0 ? `, ${assembled.skipped.length} skipped` : '') +
          (assembled.pendingFields.length > 0 ? `, ${assembled.pendingFields.length} field(s) pending` : ''),
        { groups: assembled.repeatGroups.map((g) => ({ id: g.id, bindsToArray: g.bindsToArray, fields: g.fields.length })), skipped: assembled.skipped, pendingFields: assembled.pendingFields },
        assembled.repeatGroups.length > 0 ? 'ok' : 'info',
      );
    }
  } catch (error) {
    tr.step('capture', `repeat-group detection skipped: ${error instanceof Error ? error.message : String(error)}`, undefined, 'warn');
  }

  // 1f. Cross-origin iframe reach — a field the extension can now SEE inside
  // a cross-origin iframe (messaging/frame-registry.ts's per-frame
  // content-script instances, enabled by manifest.json's `all_frames: true`)
  // but does not attempt to bind: no per-step frame-target routing exists
  // yet at replay time, so surfacing these into the normal control set would
  // let a column bind to a field that could never actually be filled.
  // Reported honestly via LearnOutcome.crossOriginFields instead — built
  // without live evidence any real target actually has a cross-origin
  // iframe worth reaching (docs/design/sapcapture.md's Phase S0 gates that
  // question); best-effort, a failure here never fails the whole learn.
  let crossOriginFields: LearnOutcome['crossOriginFields'] = [];
  try {
    const frames = await bridge.crossOriginFrames();
    for (const frame of frames) {
      const frameControls = await bridge.extractControlsInFrame(frame.frameId);
      for (const c of frameControls) {
        if (c.accessibleName) crossOriginFields!.push({ accessibleName: c.accessibleName, frameUrl: frame.url });
      }
    }
    if (crossOriginFields.length > 0) {
      tr.step(
        'capture',
        `${crossOriginFields.length} field(s) visible inside ${frames.length} cross-origin frame(s) — not yet fillable (no frame-aware replay), reported for visibility only`,
        { fields: crossOriginFields },
        'warn',
      );
    }
  } catch (error) {
    tr.step('capture', `cross-origin frame capture skipped: ${error instanceof Error ? error.message : String(error)}`, undefined, 'warn');
  }

  // 1g. Field validation probing — WITHOUT ever clicking Submit (see
  // learn/validate.ts's doc comment for exactly why this is safe: native
  // checkValidity()/validationMessage, aria-invalid, and a blur-triggered
  // custom message are all pure client-side signals, never a submit event or
  // a network request). Scoped to plain fillable text-shaped fields only —
  // the only shape validate.ts's probeValueFor can act on; every credential
  // field is excluded twice over (here by action/type, and again inside
  // validate.ts as a hard backstop). Best-effort: a failure here degrades to
  // "no validation report", never fails the whole learn.
  let validation: LearnOutcome['validation'] = [];
  try {
    const targets = controls
      .filter((c) => c.strategy.action === 'fill' && (c.type ?? '').toLowerCase() !== 'password')
      .map((c) => ({ locator: c.locator, accessibleName: c.accessibleName }));
    if (targets.length > 0) {
      const probes = await bridge.probeFieldValidation(targets);
      validation = probes.map((p) => ({
        accessibleName: p.accessibleName,
        probedValue: p.probedValue,
        valid: p.valid,
        validationMessage: p.validationMessage,
        ariaInvalid: p.ariaInvalid,
        describedByText: p.describedByText,
      }));
      const flagged = validation.filter((v) => !v.valid || v.ariaInvalid || v.validationMessage || v.describedByText);
      if (flagged.length > 0) {
        tr.step(
          'capture',
          `${flagged.length}/${validation.length} field(s) probed showed a validation signal (required/format/length) — never submitted`,
          { flagged },
          'info',
        );
      }
    }
  } catch (error) {
    tr.step('capture', `field validation probing skipped: ${error instanceof Error ? error.message : String(error)}`, undefined, 'warn');
  }

  // Previous run's per-field outcome (fed to the AI on re-learn so it changes what
  // FAILED and keeps what WORKED). Keyed by step id === slug(accessibleName).
  const priorById = new Map((opts.priorResults ?? []).map((r) => [r.id, r]));
  const priorFor = (name: string): { ok: boolean; note?: string; value?: string } | undefined => priorById.get(slugField(name));
  const outcomeText = (name: string): string | undefined => {
    const p = priorFor(name);
    if (!p) return undefined;
    return p.ok ? `held${p.value ? `: ${p.value}` : ''}` : `missed${p.note ? `: ${p.note}` : ''}`;
  };
  if (priorById.size > 0) tr.step('bind', `re-learn with prior outcomes for ${priorById.size} field(s)`, undefined, 'info');

  // 1b. AI widget resolver — for any control the deterministic classifier couldn't
  //     drive (unknown / unsupported shape), ask the model HOW to drive it from its
  //     DOM signals + the operator hint, and patch it so it becomes bindable. A new
  //     widget is fixed in-panel; if the model can't map it, it stays unsupported.
  const unsupported = controls.filter((c) => !c.strategy.supported);
  if (unsupported.length > 0) {
    log(`Asking the AI how to drive ${unsupported.length} unrecognised widget(s)…`);
    for (const c of unsupported.slice(0, 12)) {
      try {
        const reply = (await postJson(`${BACKEND}/classify-widget`, {
          signals: {
            tag: c.tag, type: c.type, role: c.role, accessibleName: c.accessibleName,
            placeholder: c.placeholder, ariaHasPopup: c.ariaHasPopup, ariaAutocomplete: c.ariaAutocomplete,
            options: c.options, containerClass: c.containerClass,
          },
          hint: opts.hint,
        })) as { ok: boolean; strategy?: { action: StrategyAction; inputTier: 'dom' | 'native' | 'cdp'; strategy?: string; verify?: Verify; supported: boolean } };
        const st = reply.strategy;
        if (reply.ok && st?.supported) {
          c.strategy = { action: st.action, inputTier: st.inputTier, supported: true, ...(st.strategy ? { strategy: st.strategy } : {}), ...(st.verify ? { verify: st.verify } : {}) };
          c.widgetClass = widgetClassForAction(st.action);
          log(`  ✓ ${c.accessibleName}: AI can drive it as "${st.action}"`);
        }
      } catch {
        /* leave unsupported — reported honestly as missed */
      }
    }
  }

  // 1c. AI strategy-overrides from the operator hint AND the last run's per-field
  //     outcome — the hint doesn't just re-run; it CHANGES how the FAILED fields take
  //     input (e.g. a field that missed becomes a "combobox" type-then-pick), while
  //     leaving fields that already held alone. Applied before binding + dry-run.
  if (opts.hint && opts.hint.trim()) {
    try {
      const reply = (await postJson(`${BACKEND}/strategy-overrides`, {
        hint: opts.hint,
        controls: controls.map((c) => ({
          locator: c.locator, label: c.accessibleName, widgetClass: c.widgetClass, action: c.strategy.action,
          tag: c.tag, role: c.role, placeholder: c.placeholder, options: c.options,
          ...(outcomeText(c.accessibleName) ? { lastOutcome: outcomeText(c.accessibleName) } : {}),
        })),
      })) as { ok: boolean; overrides?: Array<{ locator: string; action: StrategyAction; strategy?: string; verify?: Verify }> };
      const overrides = reply.ok && reply.overrides ? reply.overrides : [];
      if (overrides.length > 0) {
        const byLocator = new Map(controls.map((c) => [c.locator, c]));
        for (const o of overrides) {
          const c = byLocator.get(o.locator);
          if (!c) continue;
          c.strategy = { action: o.action, inputTier: 'native', supported: true, ...(o.strategy ? { strategy: o.strategy } : {}), ...(o.verify ? { verify: o.verify } : {}) };
          c.widgetClass = widgetClassForAction(o.action);
          log(`  ✎ ${c.accessibleName}: input method changed to "${o.action}" (your hint)`);
        }
        log(`Applied ${overrides.length} input-method change(s) from your hint.`);
      }
    } catch {
      /* hint-driven overrides are best-effort */
    }
  }

  // 2. Binding — self-schema (CSV-free) by default; LLM column-bind when a schema
  //    was supplied.
  let mapping: MappingResult;
  let columns: string[];
  try {
    if (recordSchema) {
      log('Binding record columns to controls via the model…');
      mapping = await llmBinding(controls, recordSchema, opts.hint);
      columns = recordSchema.map((f) => f.field);
    } else {
      const self = selfSchemaBinding(controls);
      mapping = self.mapping;
      columns = self.schema.map((f) => f.field);
      log(`Self-schema binding: ${mapping.mappings.length} field(s) derived from the form (no CSV).`);
    }
  } catch (error) {
    return { ok: false, mode, error: `binding failed: ${error instanceof Error ? error.message : String(error)}` };
  }

  // 2b. Dry-run values. Bind mode already has real values from the CSV. Self-schema
  //     has none — so ask the backend to synthesise realistic ones (AI-first, with a
  //     deterministic fallback). They drive F6 probing and the dry-run only; they are
  //     NEVER submitted. This is what lets the CSV-free path still dry-run the form.
  let valuesSource: 'csv' | 'ai' | 'fallback' | 'none' = sampleRecord ? 'csv' : 'none';
  if (!sampleRecord && mapping.mappings.length > 0) {
    try {
      const byId = new Map(controls.map((c) => [c.id, c]));
      const fields = mapping.mappings.map((m) => {
        const c = byId.get(m.controlId)!;
        const prior = priorFor(c.accessibleName);
        return {
          field: m.column,
          widgetClass: c.widgetClass,
          name: c.accessibleName,
          type: c.widgetClass === 'number' ? 'number' : 'string',
          ...(c.options?.length ? { options: c.options } : {}),
          ...(prior ? { lastOutcome: outcomeText(c.accessibleName), lastValue: prior.value } : {}),
        };
      });
      log('Generating dry-run values (AI, with a safe fallback)…');
      const reply = (await postJson(`${BACKEND}/sample-values`, { fields, hint: opts.hint })) as {
        ok: boolean;
        values?: Record<string, string>;
        source?: 'model' | 'fallback';
      };
      if (reply.ok && reply.values) {
        sampleRecord = reply.values;
        valuesSource = reply.source === 'model' ? 'ai' : 'fallback';
        log(`Generated ${Object.keys(reply.values).length} dry-run value(s) (${valuesSource}).`);
      }
    } catch (error) {
      log(`Dry-run value generation skipped: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // 3. F6 widget-contract probing (uses the sample values just obtained).
  try {
    await probeContracts(controls, mapping, sampleRecord, bridge, dom, log);
  } catch {
    /* probing is best-effort */
  }

  // 4. Assemble + coverage gate. Coverage is computed on the FULL step set (so a
  //    duplicate-locator collision is reported honestly), then the draft is built
  //    from a de-duplicated set so it is always schema-valid and runnable.
  const { steps: allSteps, pending } = assembleSteps(mapping.mappings, controls);
  const coverage: CoverageReport = computeCoverage(columns, controls, mapping, allSteps, pending);
  const { steps, dropped } = dedupeStepsByLocator(allSteps);
  tr.step('bind', `bound ${mapping.mappings.length}, coverage ${Math.round(coverage.coveragePct * 100)}% (${coverage.mappedColumns}/${coverage.csvColumns})`, {
    unmatched: coverage.unmatched.map((u) => u.column),
    dropped: dropped.map((d) => `${d.id} (dup of ${d.owner})`),
    gate: coverage.passed ? 'PASS' : 'NEEDS REVIEW',
  }, coverage.passed ? 'ok' : 'warn');

  const draftCandidate = {
    portalId,
    entryUrl: meta.url,
    readySelector: meta.heading ? `getByRole:heading[name="${meta.heading}"]` : 'h1',
    steps,
    repeatGroups,
    submit: {
      locator: { primary: meta.submitName ? `getByRole:button[name="${meta.submitName}"]` : 'getByRole:button[name="Submit"]', fallbacks: [] as string[] },
      idempotent: false as const,
    },
  };
  const parsed = draftRecipeSchema.safeParse(draftCandidate);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`).join('; ');
    return { ok: false, mode, error: `assembled draft invalid: ${issues}` };
  }
  const draft: DraftRecipe = parsed.data;

  // 5. G3 structural exploration + G4 rule inference (report/provenance for the
  //    human reviewer). Deep mode only — skipped on a quick refine run (expensive).
  let edges = 0;
  let ruleModel: unknown;
  if (deepExplore && !stopped()) {
    try {
      log('Learning dependency rules (structural exploration)…');
      // Skip whatever F3 already drove+reverted (same candidate space —
      // enumerateControlInteractions()) so this pass doesn't re-mutate the
      // live form to re-derive an edge F3's own pass already exercised.
      const trace = await exploreStructural(bridge, dom, { budget: opts.budget ?? 30, skip: explored.probedKeys });
      edges = trace.edges.length;
      ruleModel = inferRules({ edges: trace.edges }, `${portalId}/${formId}`);
      log(`Discovered ${edges} dependency edge(s); ${(ruleModel as { rules?: unknown[] }).rules?.length ?? 0} rule(s).`);
    } catch (error) {
      log(`Structural exploration skipped: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // 6. Dry-run (fills the live form with the sample values, never submits). Runs in
  //    both modes now — CSV values in bind mode, AI/fallback values in self-schema.
  let dryRunResult: LearnOutcome['dryRun'];
  if (sampleRecord) {
    try {
      tr.step('dry-run', `filling live form with ${valuesSource} values (never submits)`);
      const r = await dryFillDraft(draft, sampleRecord, tabId, dom, tr, opts.signal);
      dryRunResult = { ...r, source: valuesSource };
      tr.step('dry-run', `${r.held}/${r.total} fields held`, undefined, r.held === r.total ? 'ok' : 'warn');
    } catch (error) {
      dryRunResult = { skipped: `dry-run error: ${error instanceof Error ? error.message : String(error)}` };
    }
  } else {
    dryRunResult = { skipped: 'no values available — dry-run runs after ratify via the operator flow' };
  }

  // If the operator stopped during the dry-run, don't queue a half-driven proposal.
  if (stopped()) return stopOutcome;

  // 7. POST the proposal (queued for human ratification — never committed live).
  log('Submitting the proposal to the review queue…');
  let proposalId: string;
  try {
    const reply = (await postJson(`${BACKEND}/proposals`, {
      portalId,
      formId,
      draft,
      model: { meta, controls },
      coverage,
      rules: ruleModel,
      dryRun: dryRunResult,
      validation,
    })) as { ok: boolean; proposal?: { id: string } };
    if (!reply.ok || !reply.proposal) throw new Error('backend did not return a proposal');
    proposalId = reply.proposal.id;
  } catch (error) {
    return { ok: false, mode, error: `could not queue proposal: ${error instanceof Error ? error.message : String(error)}` };
  }

  // What the learner could NOT place — the honest "missed" list the operator sees so
  // they can give a hint and re-learn. Unmatched columns + widgets we can't drive +
  // fields whose locator wasn't unique.
  const missed = [
    ...coverage.unmatched.map((u) => `${u.column} — ${u.reason}`),
    ...coverage.pending.map((p) => `${p.column} — ${p.reason}`),
    ...coverage.locatorIssues.map((l) => `${l.column || l.stepId} — ${l.reason}`),
  ];

  // Print a copy-pasteable capture/missed report to the BACKEND console so it can be
  // shared for debugging. Best-effort — never blocks the result.
  try {
    const dr = dryRunResult && 'held' in dryRunResult ? dryRunResult : undefined;
    await postJson(`${BACKEND}/learn-report`, {
      portalId,
      formId,
      mode,
      hint: opts.hint,
      ok: true,
      proposalId,
      controls: controls.map((c) => ({
        name: c.accessibleName,
        widgetClass: c.widgetClass,
        action: c.strategy.action,
        locator: c.locator,
        revealedBy: c.activationPath?.map((a) => `${a.control}${a.value ? `=${a.value}` : ''}`).join(' → '),
      })),
      reveals: explored.reveals.map((r) => ({ trigger: r.trigger, revealed: r.revealed })),
      missed,
      coverage: { pct: coverage.coveragePct, mapped: coverage.mappedColumns, columns: coverage.csvColumns, passed: coverage.passed },
      dryRun: dr ? { held: dr.held, total: dr.total, source: dr.source, fails: (dr.steps ?? []).filter((s) => !s.ok).map((s) => ({ id: s.id, note: s.note })) } : undefined,
      edges,
      rules: (ruleModel as { rules?: unknown[] } | undefined)?.rules?.length ?? 0,
      irreversible: explored.irreversible,
      depthCapped: explored.depthCapped,
      crossOriginFields,
    });
  } catch {
    /* diagnostic only */
  }
  tr.step('done', `proposal ${proposalId} queued — coverage ${Math.round(coverage.coveragePct * 100)}%, missed ${missed.length}`, undefined, missed.length === 0 ? 'ok' : 'warn');

  return {
    ok: true,
    mode,
    proposalId,
    formName: meta.heading || formId,
    controls: controls.length,
    reveals: explored.reveals.length,
    edges,
    rules: (ruleModel as { rules?: unknown[] } | undefined)?.rules?.length ?? 0,
    ...(explored.irreversible && explored.irreversible.length > 0 ? { irreversible: explored.irreversible } : {}),
    ...(explored.depthCapped && explored.depthCapped.length > 0 ? { depthCapped: explored.depthCapped } : {}),
    ...(crossOriginFields.length > 0 ? { crossOriginFields } : {}),
    ...(validation.length > 0 ? { validation } : {}),
    coverage: { pct: coverage.coveragePct, passed: coverage.passed, mapped: coverage.mappedColumns, columns: coverage.csvColumns, missed },
    dryRun: dryRunResult,
  };
}
