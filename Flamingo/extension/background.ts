// Background service worker — the orchestrator (§9.1). The only component that
// talks to the backend; cannot touch pages. A SERVICE WORKER: Chrome stops it
// when idle, so run state lives in chrome.storage.session, which survives the
// worker being stopped and restarted mid-booking.

import type { Recipe } from '../shared/recipe/recipe.js';
import type { FillResult, SuccessResult, StepResult } from './runtime/monitor/index.js';
import { runComboboxStrategy, runFillStrategy, runSelectByClickStrategy, fieldPresent, inputFor, domSyntheticInput } from '../shared/runtime/widget-strategies.js';
import { messagingDomBridge } from './runtime/trusted-input.js';
import { classifyAll, assignIds } from '../shared/model/form-model.js';
import { assembleSteps, computeCoverage, type MappingResult, type CoverageReport } from '../shared/exploration/coverage.js';
import { draftRecipeSchema } from '../shared/recipe/recipe.js';

interface RecordField {
  field: string;
  type: string;
  description?: string;
  sample?: string;
}

const BACKEND = 'http://localhost:4100';

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

// §9.1: the operator is a pure content script. It drives the form entirely with
// SYNTHETIC input (page-dispatched events) — no chrome.debugger, no attach/detach
// lifecycle, no "debugger" permission, no "being debugged" banner. Proven on the
// live portal (see Task.md 2026-07-28). `inputFor` returns the synthetic transport
// for every step and throws only if a recipe were to declare inputTier "cdp",
// which this operator no longer supports.

interface ActiveRun {
  portalId: string;
  formId: string;
  recordId: string;
  dryRun: boolean;
  recipe: Recipe;
  phase: 'filling' | 'submitted';
}

type Message =
  | { type: 'LIST_RECIPES' }
  | { type: 'LIST_RECORDS'; portalId: string; formId: string }
  | { type: 'START_RUN'; tabId: number; portalId: string; formId: string; recordId: string; dryRun: boolean }
  | { type: 'GET_ACTIVE_RUN' }
  | { type: 'RUN_RESULT'; result: SuccessResult }
  | { type: 'GET_LAST_RESULT'; tabId: number }
  | { type: 'START_LEARN'; tabId: number; portalId: string; formId: string; recordSchema: RecordField[] };

chrome.runtime.onMessage.addListener((message: Message, sender, sendResponse) => {
  // Never act on a message that didn't come from this extension itself (a
  // malicious page could otherwise post directly to a listener with no origin
  // check — trigger a run, read the last result, etc).
  if (sender.id !== chrome.runtime.id) return false;
  handle(message, sender)
    .then((reply) => sendResponse(reply))
    .catch((error: unknown) =>
      sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }),
    );
  // Answer comes later — keep the reply channel open.
  return true;
});

async function handle(message: Message, sender: chrome.runtime.MessageSender): Promise<unknown> {
  switch (message.type) {
    case 'LIST_RECIPES': {
      // Freshly-ratified recipes appear here with no reload — the popup calls this
      // on open and the backend re-scans the store each time.
      const data = (await getJson(`${BACKEND}/recipes`)) as { recipes?: unknown };
      return { ok: true, recipes: data.recipes ?? [] };
    }
    case 'LIST_RECORDS':
      return { ok: true, records: await getJson(`${BACKEND}/records/${message.portalId}/${message.formId}`) };
    case 'START_RUN':
      return startRun(message);
    case 'GET_ACTIVE_RUN':
      return { ok: true, run: await getActiveRun(sender.tab?.id) };
    case 'RUN_RESULT':
      await setLastResult(sender.tab?.id, message.result);
      await clearActiveRun(sender.tab?.id);
      return { ok: true };
    case 'GET_LAST_RESULT':
      return { ok: true, result: await getLastResult(message.tabId) };
    case 'START_LEARN':
      return startLearn(message);
    default:
      return { ok: false, error: 'unknown message type' };
  }
}

// Tabs with a run currently in flight. Checked-and-set synchronously (no
// `await` between the check and the add) so two overlapping START_RUN
// messages for the same tab can never both pass — JS's lack of preemption
// between those two statements makes the race structurally impossible. The
// UI-level `els.go.disabled` in popup.ts is not a substitute for this: it's
// trivially bypassed by two separate messages (e.g. a popup reopen racing a
// still-running fill).
const runningTabs = new Set<number>();

async function startRun(message: Extract<Message, { type: 'START_RUN' }>): Promise<unknown> {
  const { tabId, portalId, formId, recordId, dryRun } = message;

  if (runningTabs.has(tabId)) {
    return { ok: false, alreadyRunning: true, error: 'A run is already in progress in this tab.' };
  }
  runningTabs.add(tabId);

  try {
    return await runFillAndSubmit(tabId, portalId, formId, recordId, dryRun);
  } finally {
    runningTabs.delete(tabId);
  }
}

async function runFillAndSubmit(
  tabId: number,
  portalId: string,
  formId: string,
  recordId: string,
  dryRun: boolean,
): Promise<unknown> {
  // Fetch everything before touching the page, so a missing recipe/record fails
  // cleanly rather than half-way through a form.
  const recipe = (await getJson(`${BACKEND}/recipes/${portalId}/${formId}`)) as Recipe;
  const record = (await getJson(`${BACKEND}/records/${portalId}/${formId}/${recordId}`)) as Record<string, unknown>;

  console.log(
    `[background] run starting — ${portalId}/${formId} v${recipe.version} · ${recordId} · ${dryRun ? 'DRY RUN' : 'LIVE SUBMIT'} · synthetic`,
  );

  await setActiveRun(tabId, { portalId, formId, recordId, dryRun, recipe, phase: 'filling' });

  try {
    // 1. Native fields — the content script runs the shared monitor for the
    //    controls it can set directly (select, checkbox). Text fills, comboboxes
    //    and button-groups are driven by the synthetic layer below.
    const result = (await sendToTab(tabId, { type: 'RUN', recipe, record, dryRun })) as FillResult | null;
    if (!result) {
      await clearActiveRun(tabId);
      return { ok: false, error: 'The page did not respond. Is the form open in this tab?' };
    }

    // 2. Value fields — text fills, comboboxes and button-groups, driven with
    //    SYNTHETIC input (no debugger). inputFor returns the synthetic transport;
    //    it throws only if a step declared inputTier "cdp" (unsupported here).
    {
      const dom = messagingDomBridge(tabId);
      // Fill in the recipe's authored order — top-to-bottom, exactly as a person
      // or a Playwright script would.
      const valueSteps = recipe.steps.filter((s) => s.action === 'combobox' || s.action === 'fill' || s.action === 'select-by-click');
      for (const step of valueSteps) {
        const value = step.bindsTo ? String(record[step.bindsTo] ?? '') : '';

        // Conditional field (required:false): fill only if the form actually
        // shows it. External Person / Internal Person swap on Source — the other
        // is absent, and an absent optional field is a skip, not a failure.
        if (step.required === false && !(await fieldPresent(dom, step.locator.primary, wait))) {
          const skip: StepResult = { id: step.id, action: step.action, ok: true, note: 'conditional field not shown — skipped' };
          const j = result.steps.findIndex((s) => s.id === step.id);
          if (j >= 0) result.steps[j] = skip;
          else result.steps.push(skip);
          console.log(`[background] ${step.id}: conditional field not shown — skipped`);
          continue;
        }

        const io = { input: inputFor(step, null, dom), dom, wait };
        const r =
          step.action === 'combobox'
            ? await runComboboxStrategy(step, value, io)
            : step.action === 'select-by-click'
              ? await runSelectByClickStrategy(step, value, io)
              : await runFillStrategy(step, value, io);
        const merged: StepResult = {
          id: step.id,
          action: step.action,
          ok: r.ok,
          value: r.ok ? r.actual || value : undefined,
          note: r.ok ? undefined : r.note,
        };
        const i = result.steps.findIndex((s) => s.id === step.id);
        if (i >= 0) result.steps[i] = merged;
        else result.steps.push(merged);
      }
      result.ok = result.steps.every((s) => s.ok);
    }

    const failed = result.steps.filter((s) => !s.ok);
    console.log(
      `[background] fill complete — ${result.steps.length - failed.length}/${result.steps.length} held` +
        (failed.length ? ` · FAILED: ${failed.map((s) => `${s.id}${s.note ? ` (${s.note})` : ''}`).join(', ')}` : ''),
    );
    await setLastResult(tabId, result);

    // 3. Submit — ONLY when armed (live, not dry-run) AND every field verified.
    //    A half-filled form is never submitted (§5.1 safe direction). The Save
    //    button is a React control like the widgets, so it needs a TRUSTED click
    //    — a synthetic .click() does not commit. controlPoint guards it: the
    //    click only fires if that point IS the Save button (never a look-alike).
    //    One attempt, never repeated (§3.3, §10.2).
    if (!dryRun && !result.ok) {
      console.warn('[background] NOT submitting — some fields did not verify (see FAILED above).');
    }
    if (!dryRun && result.ok) {
      const dom = messagingDomBridge(tabId);
      // Same tier rule for the one binding action: trusted only if the recipe
      // declared it, otherwise the synthetic click a content script can make.
      const input = domSyntheticInput(dom);
      // Playwright-style actionability: poll up to 30s (Playwright's default
      // action timeout), re-running every check each attempt until Save passes.
      // submitPoint itself does attached/visible/stable/enabled/receives-events
      // per call — so we never click a greyed-out or still-animating Save.
      let point: { x: number; y: number } | null = null;
      let lastReason = 'not found';
      let brokenLocator = false;
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        const sp = await dom.submitPoint(recipe.submit.locator.primary);
        if (sp === null) {
          brokenLocator = true;
          break; // locator itself is gone → HALT
        }
        if (sp.ready) {
          point = { x: sp.x, y: sp.y };
          break;
        }
        lastReason = sp.reason;
        await wait(100);
      }

      if (brokenLocator) {
        // §6.1: if the submit locator breaks, HALT — never healed, never guessed.
        console.warn(`[background] submit HALTED — "${recipe.submit.locator.primary}" not found`);
      } else if (!point) {
        console.warn(`[background] submit HALTED — Save never became clickable (last: ${lastReason})`);
      } else {
        console.log(`[background] submitting (${Math.round(point.x)},${Math.round(point.y)}) — ${recipe.submit.locator.primary}`);
        await setActiveRun(tabId, { portalId, formId, recordId, dryRun, recipe, phase: 'submitted' });
        await input.clickAt(point.x, point.y);
        await wait(800);
        // Enter-fallback (Phase D §5.1): if the button is STILL actionable, the
        // click didn't take — focus the resolved button and press Enter (the
        // coordinate-free path). Still one logical submit attempt (§3.3).
        const stillThere = await dom.submitPoint(recipe.submit.locator.primary);
        if (stillThere && 'ready' in stillThere && stillThere.ready) {
          console.log('[background] click did not commit — Enter-fallback (focus + Enter)');
          await dom.focusControl(recipe.submit.locator.primary);
          await input.pressKey('Enter');
        }
        await wait(1200);
        // The save is usually an SPA action (dialog closes / toast — NO page
        // reload), so resumeIfMidRun never fires and the popup hangs on
        // "verifying". Run the success check on the CURRENT page now, so the popup
        // resolves. (successCheck is still a §5.2 placeholder — task #12 — so this
        // resolves the state; a real "saved" signal comes when we capture it.)
        const check = (await sendToTab(tabId, { type: 'CHECK', recipe })) as SuccessResult | null;
        const outcome =
          check && check.phase === 'confirmed'
            ? { ok: true, phase: 'confirmed' as const, steps: result.steps, confirmation: check.confirmation }
            : check
              ? { ok: check.ok, phase: check.phase, steps: result.steps, reason: check.reason }
              : { ok: true, phase: 'submitted' as const, steps: result.steps };
        console.log(`[background] post-submit check → ${outcome.phase}${outcome.confirmation ? ` (${outcome.confirmation})` : ''}`);
        await setLastResult(tabId, outcome);
        return { ok: true, result: outcome };
      }
    }

    await clearActiveRun(tabId);
    return { ok: true, result };
  } finally {
    /* synthetic-only operator: nothing to detach */
  }
}

// Extension-native design-time learning (§4.1 steps 1-3, run from the
// extension — no CDP, no runner). Capture happens in the content script
// (already in-page — see content.ts's LEARN_EXTRACT/LEARN_META), everything
// after that is the exact same deterministic pipeline the CDP-based
// runner/src/learning/learn2.ts uses: classify → LLM bind (same backend
// endpoint) → assemble + coverage gate (shared/exploration/coverage.ts).
// Shares `runningTabs` with startRun — a page being driven by a fill-run and
// one being probed by a learn-run at the same time is exactly the same kind
// of race, just with a different verb.
async function startLearn(message: Extract<Message, { type: 'START_LEARN' }>): Promise<unknown> {
  const { tabId, portalId, formId, recordSchema } = message;

  if (runningTabs.has(tabId)) {
    return { ok: false, alreadyRunning: true, error: 'A run or learn pass is already in progress in this tab.' };
  }
  runningTabs.add(tabId);
  try {
    const raw = await sendToTab(tabId, { type: 'LEARN_EXTRACT' });
    if (!raw || !Array.isArray(raw) || raw.length === 0) {
      return { ok: false, error: 'No fillable fields found on this page. Is the form open in this tab?' };
    }
    const meta = (await sendToTab(tabId, { type: 'LEARN_META' })) as { submitName: string; heading: string } | null;

    const controls = assignIds(classifyAll(raw));
    console.log(`[background] learn: captured ${controls.length} control(s) · heading "${meta?.heading ?? ''}" · submit "${meta?.submitName ?? ''}"`);

    const reply = (await postJson(`${BACKEND}/map-model`, { controls, recordSchema })) as { ok: boolean; mapping?: MappingResult; error?: string };
    if (!reply.ok || !reply.mapping) return { ok: false, error: `map-model failed: ${reply.error ?? 'no mapping returned'}` };

    const { steps, pending } = assembleSteps(reply.mapping.mappings, controls);
    const coverage: CoverageReport = computeCoverage(
      recordSchema.map((f) => f.field),
      controls,
      reply.mapping,
      steps,
      pending,
    );

    const draft = {
      portalId,
      entryUrl: '',
      readySelector: meta?.heading ? `getByRole:heading[name="${meta.heading}"]` : 'h1',
      steps,
      submit: {
        locator: { primary: meta?.submitName ? `getByRole:button[name="${meta.submitName}"]` : 'getByRole:button[name="Submit"]', fallbacks: [] },
        idempotent: false,
      },
    };
    const parsed = draftRecipeSchema.safeParse(draft);
    if (!parsed.success) {
      return { ok: false, error: `Assembled draft failed schema validation: ${parsed.error.issues.map((i) => i.message).join('; ')}`, coverage };
    }

    // Persist for review — the extension has no filesystem access, so this
    // goes through the SAME backend route (portals/<portalId>/drafts/<formId>.json)
    // learn2.ts's writeFileSync targets, just reached over HTTP.
    await postJson(`${BACKEND}/design-time/draft/${portalId}/${formId}`, parsed.data);

    return { ok: true, draft: parsed.data, coverage };
  } finally {
    runningTabs.delete(tabId);
  }
}

// --- backend ---------------------------------------------------------------

async function getJson(url: string): Promise<unknown> {
  console.log('[background] GET', url);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Backend returned ${response.status} for ${url}`);
  return response.json();
}

async function postJson(url: string, body: unknown): Promise<unknown> {
  console.log('[background] POST', url);
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`Backend returned ${response.status} for ${url}: ${await response.text().catch(() => '')}`);
  return response.json();
}

// --- page ------------------------------------------------------------------

function sendToTab(tabId: number, message: unknown): Promise<unknown> {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, message, (reply: unknown) => {
      if (chrome.runtime.lastError) return resolve(null);
      resolve(reply);
    });
  });
}

// --- run state, kept where a service-worker restart cannot lose it ---------

const runKey = (tabId: number): string => `run:${tabId}`;
const resultKey = (tabId: number): string => `result:${tabId}`;

async function setActiveRun(tabId: number, run: ActiveRun): Promise<void> {
  await chrome.storage.session.set({ [runKey(tabId)]: run });
}

async function getActiveRun(tabId: number | undefined): Promise<ActiveRun | null> {
  if (tabId === undefined) return null;
  const stored = await chrome.storage.session.get(runKey(tabId));
  return (stored[runKey(tabId)] as ActiveRun | undefined) ?? null;
}

async function clearActiveRun(tabId: number | undefined): Promise<void> {
  if (tabId === undefined) return;
  await chrome.storage.session.remove(runKey(tabId));
}

async function setLastResult(tabId: number | undefined, result: unknown): Promise<void> {
  if (tabId === undefined) return;
  await chrome.storage.session.set({ [resultKey(tabId)]: { at: Date.now(), result } });
}

async function getLastResult(tabId: number | undefined): Promise<unknown> {
  if (tabId === undefined) return null;
  const stored = await chrome.storage.session.get(resultKey(tabId));
  return stored[resultKey(tabId)] ?? null;
}
