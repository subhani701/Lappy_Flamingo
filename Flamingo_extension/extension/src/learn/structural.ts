// G3 structural exploration — the EXTENSION live-drive loop (Design-Time Form
// Compiler §3–§6). This is the transport twin of runner/src/structural-explorer.ts:
// identical algorithm (apply → wait-stable → diff structural + behavioral → score
// impact → revert → PROVE restoration), but driven over the content-script bridges
// instead of Playwright. The pure core (enumerate/impact/behavioral-diff) is the
// shared module both drivers import — so what the runner proved is what ships.
//
// Safety (unchanged from G3): never clicks submit, backs out of creation dialogs,
// and if a probe can't be reverted to the pre-probe structural state that branch is
// STOPPED and reported rather than continued on a dirty form.

import { classifyAll } from '../../../shared/form-model.js';
import { diffStates, deltaSize, canonicalHash, type StructuralState } from '../../../shared/form-state.js';
import {
  enumerateControlInteractions,
  computeImpact,
  behavioralDiff,
  toStructural,
  interactionKey,
  type ControlObs,
  type StructuralEdge,
  type ExplorationTrace,
} from '../../../shared/structural-core.js';
import type { DomBridge } from '../../../shared/widget-strategies.js';
import type { LearnBridge } from '../messaging/learn-bridge.js';
import { SUBMIT_SHAPED_WORDS } from '../../../shared/button-safety.js';

interface Snapshot {
  structural: StructuralState;
  obs: Map<string, ControlObs>;
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function captureSnapshot(bridge: LearnBridge): Promise<Snapshot> {
  const classified = classifyAll(await bridge.extractControls());
  const obs = new Map<string, ControlObs>();
  for (const c of classified) {
    obs.set(c.locator, {
      locator: c.locator,
      name: c.accessibleName,
      widgetClass: c.widgetClass,
      enabled: c.disabled !== true,
      required: c.required === true,
      options: c.options ?? [],
    });
  }
  const structural: StructuralState = { stepKey: '', controls: [...obs.values()].map(toStructural) };
  return { structural, obs };
}

async function stableSnapshot(bridge: LearnBridge): Promise<Snapshot> {
  let s = await captureSnapshot(bridge);
  await wait(400);
  const again = await captureSnapshot(bridge);
  if (canonicalHash(again.structural) !== canonicalHash(s.structural)) s = again;
  return s;
}

// Best-effort dismiss of a creation dialog the probe opened (never on the form itself).
async function backOutOfDialog(dom: DomBridge): Promise<void> {
  for (const name of ['Cancel', 'Close', 'Discard']) {
    const pt = await dom.controlPoint(`getByRole:button[name="${name}"]`);
    if (pt) {
      await dom.syntheticClickAt(pt.x, pt.y);
      return;
    }
  }
}

export async function exploreStructural(
  bridge: LearnBridge,
  dom: DomBridge,
  opts: { budget?: number; skip?: Set<string> } = {},
): Promise<ExplorationTrace> {
  const budget = opts.budget ?? 40;

  const baseSnap = await stableSnapshot(bridge);
  const baseHash = canonicalHash(baseSnap.structural);
  const baseClassified = classifyAll(await bridge.extractControls());
  const knownLocators = new Set(baseSnap.obs.keys());
  const merged = new Map(baseSnap.obs);

  // Skip anything F3 (exploreReveals) already drove+reverted in this same
  // learn run — enumerateControlInteractions() is the identical candidate
  // space both passes enumerate from, so without this filter this pass
  // silently re-mutates the live form to re-derive an edge F3 already proved.
  const candidates = enumerateControlInteractions(baseClassified).filter(
    (it) => !opts.skip?.has(interactionKey(it.locator, it.value)),
  );
  const edges: StructuralEdge[] = [];
  const skipped: Array<{ label: string; reason: string }> = [];
  const irreversible: Array<{ label: string; reason: string }> = [];
  let attempted = 0;
  let structuralChanges = 0;
  let behavioralChangesN = 0;
  let reverted = 0;

  for (const it of candidates) {
    const tag = `${it.label}${it.value ? `="${it.value}"` : ''}`;
    if (attempted >= budget) {
      skipped.push({ label: tag, reason: 'budget exhausted' });
      continue;
    }
    if (SUBMIT_SHAPED_WORDS.test(it.label) || (it.value && SUBMIT_SHAPED_WORDS.test(it.value))) {
      skipped.push({ label: tag, reason: 'submit-shaped — never interacted' });
      continue;
    }
    attempted++;

    const before = await stableSnapshot(bridge);
    const beforeHash = canonicalHash(before.structural);
    const dialogsBefore = await bridge.visibleDialogCount();
    try {
      const pt = it.kind === 'toggle' ? await dom.controlPoint(it.locator) : await dom.selectOptionPoint(it.locator, it.value ?? '');
      if (!pt || !(await dom.syntheticClickAt(pt.x, pt.y))) {
        skipped.push({ label: tag, reason: 'not clickable' });
        continue;
      }
      await wait(600);

      if ((await bridge.visibleDialogCount()) > dialogsBefore) {
        await backOutOfDialog(dom);
        skipped.push({ label: tag, reason: 'opened a creation dialog — backed out' });
        continue;
      }

      const after = await stableSnapshot(bridge);
      const delta = diffStates(before.structural, after.structural);
      const behavioral = behavioralDiff(before.obs, after.obs);
      if (deltaSize(delta) > 0) structuralChanges++;
      if (behavioral.length > 0) behavioralChangesN++;
      if (deltaSize(delta) > 0 || behavioral.length > 0) {
        const impact = computeImpact(delta, behavioral, knownLocators);
        edges.push({ interaction: it, delta, behavioral, impact, revealed: delta.added.map((c) => c.locator) });
        for (const c of delta.added) {
          if (!merged.has(c.locator)) {
            merged.set(
              c.locator,
              after.obs.get(c.locator) ?? { locator: c.locator, name: c.locator, widgetClass: c.widgetClass, enabled: c.enabled, required: c.required, options: [] },
            );
          }
          knownLocators.add(c.locator);
        }
      }
    } catch {
      skipped.push({ label: tag, reason: 'interaction error' });
    } finally {
      try {
        if (it.kind === 'toggle') {
          const pt = await dom.controlPoint(it.locator);
          if (pt) await dom.syntheticClickAt(pt.x, pt.y);
        } else if (it.value && it.revertValue) {
          const pt = await dom.selectOptionPoint(it.locator, it.revertValue);
          if (pt) await dom.syntheticClickAt(pt.x, pt.y);
        }
        await wait(400);
      } catch {
        /* best-effort */
      }
      const restored = canonicalHash((await stableSnapshot(bridge)).structural);
      if (restored === beforeHash) reverted++;
      else irreversible.push({ label: tag, reason: `not restored (pre ${beforeHash} → post ${restored})` });
    }
  }

  const driftFromBaseAtEnd = canonicalHash((await stableSnapshot(bridge)).structural) !== baseHash;

  return {
    base: [...baseSnap.obs.values()],
    merged: [...merged.values()],
    edges,
    irreversible,
    skipped,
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
    },
  };
}
