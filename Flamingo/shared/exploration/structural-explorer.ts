// G3 — Evidence-based single-hop structural explorer (host-agnostic core).
// Design-Time Form Compiler, EXPLORATION-ENGINE-DESIGN.md §3–§6.
//
// From a base state, enumerate candidate interactions (from the G2 classification),
// apply each → wait for stability → DIFF the structural AND behavioral state → score its
// IMPACT → REVERT and PROVE restoration (canonical-hash equality). Every non-inert
// interaction yields a first-order dependency edge, from OBSERVED evidence only. Safe:
// never clicks submit, backs out of creation dialogs, and — per the G3 acceptance
// criteria — if an interaction cannot be reverted to the pre-probe structural state, that
// branch is STOPPED and reported rather than continued on a dirty form.
//
// This file is transport-agnostic: it drives through an injected `ExplorationHost`
// instead of a Playwright `Page`, so the SAME algorithm runs against a CDP-connected
// page (runner/src/exploration/structural-explorer.ts's `playwrightExplorationHost`)
// or directly inside an extension content script (already in-page, no CDP at all).
// Pure parts (enumerate, impact, behavioral diff, coverage) are unit-tested with no
// host at all; `exploreStructural` itself is live-DOM-only, tested manually per host.

import { classifyExploration } from './policy.js';
import { diffStates, deltaSize, canonicalHash, type StructuralControl, type StructuralState, type StateDelta } from '../model/form-state.js';
import type { ClassifiedControl } from '../model/form-model.js';
import type { DomBridge } from '../runtime/widget-strategies.js';
import type { Verify } from '../recipe/recipe.js';

export interface Interaction {
  kind: 'toggle' | 'select-option';
  locator: string;
  label: string;
  value?: string;
  revertValue?: string;
}

// One control's full observation (structural + behavioral).
export interface ControlObs {
  locator: string;
  name: string;
  widgetClass: string;
  enabled: boolean;
  required: boolean;
  options: string[]; // for behavioral (option-set) diffing
  // Carried straight from classification (StrategyHint.verify) — deterministic
  // per widgetClass, not observed here. Preserved through merge so G5/G6 can
  // prove a combobox's commitment without re-deriving it (§11.5: the compiler
  // must never silently invent this — it has to come from real evidence).
  verify?: Verify;
}
export interface Snapshot {
  structural: StructuralState;
  obs: Map<string, ControlObs>;
}

// A behavioral change = a control that PERSISTS (same locator, same structural sig) but
// whose option-set changed — the Country→Port class of dependency.
export interface BehavioralChange {
  locator: string;
  fromCount: number;
  toCount: number;
}

export interface Impact {
  structural: number; // magnitude of the structural delta
  behavioral: number; // # controls whose option-set changed
  novelty: number; // # revealed controls not seen before
  confidence: number; // 0..1 (G3: single observation ⇒ 1; G7 adds reproducibility)
  score: number;
}

export interface StructuralEdge {
  interaction: Interaction;
  delta: StateDelta;
  behavioral: BehavioralChange[];
  impact: Impact;
  revealed: string[];
  depth?: number; // 1 = single-hop (default); 2 = discovered from a revealed state (G7)
  path?: Interaction[]; // for depth 2: [trigger, secondInteraction] — the activation prefix
}

export interface ExplorationMetrics {
  attempted: number;
  structuralChanges: number; // interactions with a non-empty structural delta
  behavioralChanges: number; // interactions with a behavioral change
  edges: number;
  baseControls: number;
  newControls: number; // revealed beyond base
  mergedControls: number;
  irreversible: number;
  reverted: number; // interactions proven restored (post-revert hash == pre-probe hash)
  driftFromBaseAtEnd: boolean;
  multiHopEdges?: number; // G7 depth-2 edges discovered (present when depth ≥ 2)
}

export interface ExplorationTrace {
  base: ControlObs[];
  merged: ControlObs[];
  edges: StructuralEdge[];
  irreversible: Array<{ label: string; reason: string }>;
  skipped: Array<{ label: string; reason: string }>;
  // A probe that made the control set SHRINK — named explicitly (not just
  // folded into impact.structural's aggregate count) so a reviewer sees which
  // fields actually vanished, e.g. a probe that collapsed an unrelated section.
  shrinkage: Array<{ trigger: string; vanished: string[] }>;
  metrics: ExplorationMetrics;
  aborted?: string;
}

// --- pure helpers (unit-tested) --------------------------------------------

export function toStructural(c: ControlObs): StructuralControl {
  return { locator: c.locator, widgetClass: c.widgetClass, visible: true, enabled: c.enabled, required: c.required };
}

export function enumerateControlInteractions(controls: ClassifiedControl[]): Interaction[] {
  const out: Interaction[] = [];
  for (const c of controls) {
    const decision = classifyExploration({
      widgetClass: c.widgetClass,
      optionCount: c.options?.length ?? 0,
      isAsync: c.widgetClass === 'async-search-select',
      name: `${c.accessibleName ?? ''} ${c.placeholder ?? ''}`,
    });
    if (c.widgetClass === 'checkbox') {
      out.push({ kind: 'toggle', locator: c.locator, label: c.accessibleName });
      continue;
    }
    if (decision.policy.kind === 'explore-all' && (c.options?.length ?? 0) > 0) {
      const active = c.value;
      for (const value of c.options!) {
        if (value === active) continue;
        out.push({ kind: 'select-option', locator: c.locator, label: c.accessibleName, value, revertValue: active });
      }
    }
    // async / cluster / skip → not enumerated here (G7).
  }
  return out;
}

// Behavioral diff: persisting controls (same locator, same structural sig) whose option-set
// changed. Structural changes (enabled/required/visible) are captured by diffStates; this is
// specifically the option-source dependency signal.
export function behavioralDiff(before: Map<string, ControlObs>, after: Map<string, ControlObs>): BehavioralChange[] {
  const out: BehavioralChange[] = [];
  for (const [locator, b] of before) {
    const a = after.get(locator);
    if (!a) continue;
    const bo = b.options.join('␟');
    const ao = a.options.join('␟');
    if (bo !== ao) out.push({ locator, fromCount: b.options.length, toCount: a.options.length });
  }
  return out;
}

// G7 — evidence-gated expansion (EXPLORATION-ENGINE-DESIGN.md §3): only edges that DEMONSTRATED
// impact above threshold earn a second hop, and only reversible triggers (single-hop revert
// proven) that revealed new controls. Deduped by trigger (locator+value) so one trigger is
// expanded once. Pure + unit-tested. This is what makes the k² pairwise pass fall out among the
// FEW high-impact controls instead of being assumed across all N.
export function expandableEdges(edges: StructuralEdge[], irreversibleLabels: Set<string>, minScore = 4): StructuralEdge[] {
  const seen = new Set<string>();
  const out: StructuralEdge[] = [];
  for (const e of [...edges].sort((a, b) => b.impact.score - a.impact.score)) {
    if ((e.depth ?? 1) !== 1) continue; // only expand first-order edges
    if (e.impact.score < minScore) continue; // evidence gate
    if (e.revealed.length === 0) continue; // must have opened new structure to expand into
    const tag = `${e.interaction.label}${e.interaction.value ? `="${e.interaction.value}"` : ''}`;
    if (irreversibleLabels.has(tag)) continue; // never re-enter a state we can't leave
    const key = `${e.interaction.locator}|${e.interaction.value ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out;
}

export function computeImpact(delta: StateDelta, behavioral: BehavioralChange[], knownLocators: Set<string>): Impact {
  const structural = deltaSize(delta);
  const behavioralN = behavioral.length;
  const novelty = delta.added.filter((a) => !knownLocators.has(a.locator)).length;
  const confidence = 1;
  const score = structural + 2 * novelty + behavioralN;
  return { structural, behavioral: behavioralN, novelty, confidence, score };
}

// Approximate deterministic name-match coverage (NOT the LLM binding — a metric only):
// a CSV column is "covered" if some control name shares strong token overlap.
const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export function columnCovered(column: string, controlNames: string[]): boolean {
  const col = norm(column);
  if (!col) return false;
  const tokens = col.split(' ').filter((t) => t.length > 2);
  return controlNames.some((cn) => {
    const c = norm(cn);
    if (!c) return false;
    if (c.includes(col) || col.includes(c)) return true;
    const strong = tokens.filter((t) => c.includes(t)).length;
    return tokens.length > 0 && strong >= Math.ceil(tokens.length / 2);
  });
}
export function coverage(columns: string[], controlNames: string[]): { matched: number; total: number; pct: number } {
  const matched = columns.filter((col) => columnCovered(col, controlNames)).length;
  return { matched, total: columns.length, pct: columns.length ? matched / columns.length : 0 };
}

// A real page navigation (the probe's click submitted a form, followed a link,
// or otherwise left the page) surfaces through Playwright as a torn-down
// execution context — Playwright's own message for exactly this case is
// "Execution context was destroyed, most likely because of a navigation." A
// content-script host reports the equivalent as an "Extension context
// invalidated" error when the page itself navigates out from under it.
// Recognising this distinctly matters: it is the single most important thing to
// report to the operator (the form being learned is no longer even the same
// page), and treating it the same as an ordinary "this trigger did nothing"
// skip would silently lose that signal.
export function isNavigationError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return /execution context was destroyed|target closed|target page,? context or browser has been closed|extension context invalidated|navigat/i.test(
    error.message,
  );
}

// --- transport boundary ------------------------------------------------------

// Everything exploreStructural needs from its environment, and nothing more.
// A Playwright-backed host round-trips through CDP; a content-script host
// calls straight through to in-page functions — the algorithm below doesn't
// know or care which.
export interface ExplorationHost {
  // A single capture pass — one call, no internal stability wait (that's
  // layered on top by stableSnapshot below, uniformly for every host).
  snapshot(): Promise<Snapshot>;
  // The full classified control list — richer than Snapshot.obs (carries
  // `value`/`placeholder`/etc.), needed for enumerateControlInteractions to
  // correctly detect the currently-active option and build interactions.
  // Deliberately a separate call from snapshot(): the structural/behavioral
  // diff only ever needs the narrow ControlObs shape, so keeping them apart
  // means a host can capture the cheap one far more often without paying for
  // full classification every time.
  classify(): Promise<ClassifiedControl[]>;
  wait(ms: number): Promise<void>;
  dom: Pick<DomBridge, 'controlPoint' | 'selectOptionPoint' | 'syntheticClickAt'>;
  dialogCount(): Promise<number>;
  // Best-effort: dismiss a dialog a probe just opened (Cancel/Close/Discard).
  // Never throws; a host that can't find a dismiss button just does nothing.
  dismissDialog(): Promise<void>;
}

async function stableSnapshot(host: ExplorationHost): Promise<Snapshot> {
  let s = await host.snapshot();
  await host.wait(400);
  const again = await host.snapshot();
  if (canonicalHash(again.structural) !== canonicalHash(s.structural)) s = again; // not yet stable → take the later
  return s;
}

const SUBMIT_WORD = /^(save|submit|create|book|confirm|update|delete|remove|send|proceed|finish)\b/i;

async function click(dom: ExplorationHost['dom'], pt: { x: number; y: number } | null): Promise<boolean> {
  return pt ? dom.syntheticClickAt(pt.x, pt.y) : false;
}

// Apply an interaction, wait, diff vs `before`, revert + prove restoration. Shared by the
// single-hop loop and the G7 second hop so BOTH obey the same safety (creation-dialog guard,
// hash-verified revert). Returns the observed edge (or null if inert/skipped) + revert proof.
interface ProbeResult {
  edge: StructuralEdge | null;
  reverted: boolean;
  after?: Snapshot;
  skipReason?: string;
}
async function probeInteraction(host: ExplorationHost, it: Interaction, before: Snapshot, knownLocators: Set<string>): Promise<ProbeResult> {
  const beforeHash = canonicalHash(before.structural);
  try {
    const dialogsBefore = await host.dialogCount();
    const pt = it.kind === 'toggle' ? await host.dom.controlPoint(it.locator) : await host.dom.selectOptionPoint(it.locator, it.value ?? '');
    if (!(await click(host.dom, pt))) return { edge: null, reverted: true, skipReason: 'not clickable' };
    await host.wait(600);
    if ((await host.dialogCount()) > dialogsBefore) {
      await host.dismissDialog();
      return { edge: null, reverted: true, skipReason: 'opened a creation dialog — backed out' };
    }
    const after = await stableSnapshot(host);
    const delta = diffStates(before.structural, after.structural);
    const behavioral = behavioralDiff(before.obs, after.obs);
    let edge: StructuralEdge | null = null;
    if (deltaSize(delta) > 0 || behavioral.length > 0) {
      edge = { interaction: it, delta, behavioral, impact: computeImpact(delta, behavioral, knownLocators), revealed: delta.added.map((c) => c.locator) };
    }
    // revert + prove
    try {
      if (it.kind === 'toggle') await click(host.dom, await host.dom.controlPoint(it.locator));
      else if (it.value && it.revertValue) await click(host.dom, await host.dom.selectOptionPoint(it.locator, it.revertValue));
      await host.wait(400);
    } catch { /* best-effort */ }
    const reverted = canonicalHash((await stableSnapshot(host)).structural) === beforeHash;
    return { edge, reverted, after };
  } catch (error) {
    // Never throw out of a probe — a torn-down page (navigation) must come
    // back as a reported, distinguishable result, not an uncaught rejection
    // that would abort the whole exploration run with the trace so far lost.
    if (isNavigationError(error)) return { edge: null, reverted: false, skipReason: `navigated away — ${(error as Error).message}` };
    return { edge: null, reverted: false, skipReason: 'interaction error' };
  }
}

export async function exploreStructural(host: ExplorationHost, opts: { budget?: number; depth?: number } = {}): Promise<ExplorationTrace> {
  const budget = opts.budget ?? 40;
  const depth = opts.depth ?? 1;

  const baseSnap = await stableSnapshot(host);
  const baseHash = canonicalHash(baseSnap.structural);
  const baseClassified = await host.classify(); // for enumeration (needs widgetClass/options/value)
  const knownLocators = new Set(baseSnap.obs.keys());
  const merged = new Map(baseSnap.obs);

  const candidates = enumerateControlInteractions(baseClassified);
  const edges: StructuralEdge[] = [];
  const skipped: Array<{ label: string; reason: string }> = [];
  const irreversible: Array<{ label: string; reason: string }> = [];
  const shrinkage: Array<{ trigger: string; vanished: string[] }> = [];
  let attempted = 0;
  let structuralChanges = 0;
  let behavioralChangesN = 0;
  let reverted = 0;
  // Set the moment a probe's click tears down the page itself (a real
  // navigation) — from here on we stop interacting entirely rather than risk
  // clicking blind on a page we no longer recognise.
  let abortedReason: string | undefined;

  for (const it of candidates) {
    const tag = `${it.label}${it.value ? `="${it.value}"` : ''}`;
    if (abortedReason) break;
    if (attempted >= budget) {
      skipped.push({ label: tag, reason: 'budget exhausted' });
      continue;
    }
    if (SUBMIT_WORD.test(it.label) || (it.value && SUBMIT_WORD.test(it.value))) {
      skipped.push({ label: tag, reason: 'submit-shaped — never interacted' });
      continue;
    }
    attempted++;

    const before = await stableSnapshot(host); // fresh each probe (honest even if a prior probe drifted)
    const beforeHash = canonicalHash(before.structural);
    const dialogsBefore = await host.dialogCount();
    try {
      const pt = it.kind === 'toggle' ? await host.dom.controlPoint(it.locator) : await host.dom.selectOptionPoint(it.locator, it.value ?? '');
      if (!(await click(host.dom, pt))) {
        skipped.push({ label: tag, reason: 'not clickable' });
        continue;
      }
      await host.wait(600);

      if ((await host.dialogCount()) > dialogsBefore) {
        await host.dismissDialog();
        skipped.push({ label: tag, reason: 'opened a creation dialog — backed out' });
        continue;
      }

      const after = await stableSnapshot(host);
      const delta = diffStates(before.structural, after.structural);
      const behavioral = behavioralDiff(before.obs, after.obs);
      if (deltaSize(delta) > 0) structuralChanges++;
      if (behavioral.length > 0) behavioralChangesN++;
      if (delta.removed.length > 0) {
        shrinkage.push({ trigger: tag, vanished: delta.removed.map((c) => c.locator) });
      }
      if (deltaSize(delta) > 0 || behavioral.length > 0) {
        const impact = computeImpact(delta, behavioral, knownLocators);
        edges.push({ interaction: it, delta, behavioral, impact, revealed: delta.added.map((c) => c.locator) });
        for (const c of delta.added) {
          if (!merged.has(c.locator)) merged.set(c.locator, after.obs.get(c.locator) ?? { locator: c.locator, name: c.locator, widgetClass: c.widgetClass, enabled: c.enabled, required: c.required, options: [] });
          knownLocators.add(c.locator);
        }
      }
    } catch (error) {
      if (isNavigationError(error)) {
        abortedReason = `navigated away during "${tag}" — the click left the form's page entirely; exploration halted rather than continuing on an unrecognised page`;
        skipped.push({ label: tag, reason: 'navigated away — exploration halted, see `aborted`' });
      } else {
        skipped.push({ label: tag, reason: 'interaction error' });
      }
    } finally {
      // Revert, then PROVE restoration. If the probe can't be restored to the pre-probe
      // structural state, STOP that branch (record it) rather than continue on a dirty form.
      // Skipped entirely once aborted — a page we just navigated away from is not
      // something to keep clicking on, blind, hoping to land back where we started.
      if (!abortedReason) {
        try {
          if (it.kind === 'toggle') await click(host.dom, await host.dom.controlPoint(it.locator));
          else if (it.value && it.revertValue) await click(host.dom, await host.dom.selectOptionPoint(it.locator, it.revertValue));
          await host.wait(400);
        } catch {
          /* best-effort */
        }
        try {
          const restored = canonicalHash((await stableSnapshot(host)).structural);
          if (restored === beforeHash) reverted++;
          else irreversible.push({ label: tag, reason: `not restored (pre ${beforeHash} → post ${restored})` });
        } catch (error) {
          if (isNavigationError(error)) abortedReason = `navigated away while verifying the revert of "${tag}"`;
          else irreversible.push({ label: tag, reason: 'could not verify restoration (post-revert snapshot failed)' });
        }
      }
    }
  }

  // --- G7: evidence-gated SECOND hop -----------------------------------------
  // For each high-impact, reversible first-order trigger: RE-ENTER its revealed state, enumerate
  // interactions on the NEWLY revealed controls only, probe each (diff vs the hop-1 state), record
  // depth-2 edges + merge deeper controls, then leave the state (reverse-order path revert) and
  // PROVE we're back at base — else stop that branch. Off by default (depth 1 = unchanged G3).
  let multiHopEdges = 0;
  if (depth >= 2 && !abortedReason) {
    const irreversibleLabels = new Set(irreversible.map((r) => r.label));
    for (const trig of expandableEdges(edges, irreversibleLabels)) {
      if (abortedReason) break;
      if (attempted >= budget) { skipped.push({ label: 'hop2', reason: 'budget exhausted' }); break; }
      const t = trig.interaction;
      const trigTag = `${t.label}${t.value ? `="${t.value}"` : ''}`;
      try {
        const preHash = canonicalHash((await stableSnapshot(host)).structural);
        // enter the state
        const enterPt = t.kind === 'toggle' ? await host.dom.controlPoint(t.locator) : await host.dom.selectOptionPoint(t.locator, t.value ?? '');
        if (!(await click(host.dom, enterPt))) { skipped.push({ label: `${trigTag} → *`, reason: 'hop2: trigger not re-clickable' }); continue; }
        await host.wait(600);
        const hop1 = await stableSnapshot(host);
        // enumerate ONLY the newly-revealed controls (the frontier this trigger opened)
        const hop1Classified = (await host.classify()).filter((c) => trig.revealed.includes(c.locator));
        const hop2Candidates = enumerateControlInteractions(hop1Classified);
        for (const it2 of hop2Candidates) {
          if (attempted >= budget) break;
          if (SUBMIT_WORD.test(it2.label) || (it2.value && SUBMIT_WORD.test(it2.value))) continue;
          attempted++;
          const r = await probeInteraction(host, it2, hop1, knownLocators);
          if (r.skipReason?.startsWith('navigated away')) {
            abortedReason = `navigated away during hop2 probe "${trigTag} → ${it2.label}"`;
            break;
          }
          if (!r.reverted) { irreversible.push({ label: `${trigTag} → ${it2.label}`, reason: 'hop2 not restored' }); break; }
          if (r.edge && (deltaSize(r.edge.delta) > 0)) {
            multiHopEdges++;
            const compound: StructuralEdge = { ...r.edge, depth: 2, path: [t, it2] };
            edges.push(compound);
            if (r.edge.delta.removed.length > 0) {
              shrinkage.push({ trigger: `${trigTag} → ${it2.label}`, vanished: r.edge.delta.removed.map((c) => c.locator) });
            }
            for (const c of r.edge.delta.added) {
              if (!merged.has(c.locator)) merged.set(c.locator, r.after?.obs.get(c.locator) ?? { locator: c.locator, name: c.locator, widgetClass: c.widgetClass, enabled: c.enabled, required: c.required, options: [] });
              knownLocators.add(c.locator);
            }
          }
        }
        if (!abortedReason) {
          // leave the state (revert the trigger) and PROVE we're back at base
          try {
            if (t.kind === 'toggle') await click(host.dom, await host.dom.controlPoint(t.locator));
            else if (t.value && t.revertValue) await click(host.dom, await host.dom.selectOptionPoint(t.locator, t.revertValue));
            await host.wait(400);
          } catch { /* best-effort */ }
          if (canonicalHash((await stableSnapshot(host)).structural) === preHash) reverted++;
          else irreversible.push({ label: `${trigTag} (hop2 exit)`, reason: 'trigger not restored after hop2' });
        }
      } catch (error) {
        if (isNavigationError(error)) abortedReason = `navigated away entering hop2 state "${trigTag}"`;
        else skipped.push({ label: `${trigTag} → *`, reason: 'hop2 interaction error' });
      }
    }
  }

  let driftFromBaseAtEnd = true; // if we can't even check (e.g. aborted), assume drift — the safe default
  try {
    driftFromBaseAtEnd = canonicalHash((await stableSnapshot(host)).structural) !== baseHash;
  } catch {
    /* page navigated away entirely — can't verify, driftFromBaseAtEnd stays true */
  }

  return {
    base: [...baseSnap.obs.values()],
    merged: [...merged.values()],
    edges,
    irreversible,
    skipped,
    shrinkage,
    metrics: {
      attempted,
      structuralChanges,
      behavioralChanges: behavioralChangesN,
      edges: edges.length,
      baseControls: baseSnap.obs.size,
      newControls: merged.size - baseSnap.obs.size,
      mergedControls: merged.size,
      irreversible: irreversible.length,
      reverted,
      driftFromBaseAtEnd,
      multiHopEdges,
    },
    ...(abortedReason ? { aborted: abortedReason } : {}),
  };
}
