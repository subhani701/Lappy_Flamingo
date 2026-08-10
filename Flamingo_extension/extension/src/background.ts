// Background service worker — the orchestrator (§9.1). The only component that
// talks to the backend; cannot touch pages. A SERVICE WORKER: Chrome stops it
// when idle, so run state lives in chrome.storage.session, which survives the
// worker being stopped and restarted mid-booking.

import type { Recipe } from '../../shared/recipe.js';
import type { FillResult, SuccessResult, StepResult } from './runtime/monitor.js';
import { runComboboxStrategy, runFillStrategy, runSelectByClickStrategy, runSelectManyStrategy, runOtpStrategy, fieldPresent, inputFor, domSyntheticInput, fillRepeatGroup } from '../../shared/widget-strategies.js';
import { messagingDomBridge } from './messaging/dom-bridge.js';
import { learnForm, dryFillDraft, makeTracer, type LearnOutcome } from './learn/orchestrator.js';
import type { DraftRecipe } from '../../shared/recipe.js';
// Frame registry (cross-origin iframe reach) — see messaging/frame-registry.ts's
// doc comment. A shared module (not owned here): this file registers
// FRAME_ANNOUNCE messages into it, while messaging/learn-bridge.ts queries +
// sends to frames on the orchestrator's behalf. orchestrator.ts must not
// import from background.ts (background.ts already imports FROM
// orchestrator.ts — a back-reference would be circular).
import { registerFrame } from './messaging/frame-registry.js';

const BACKEND = 'http://localhost:4000';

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
  // Design-time learning (§4) — the extension now owns onboarding, not just replay.
  | { type: 'START_LEARN'; tabId: number; portalId: string; formId: string; csv?: string | null; hint?: string; missed?: string[]; deepExplore?: boolean; priorResults?: Array<{ id: string; ok: boolean; note?: string; value?: string }> }
  | { type: 'GET_LEARN_STATUS'; tabId: number }
  | { type: 'STOP'; tabId: number }
  | { type: 'DRY_RUN'; tabId: number; proposalId: string; values?: Record<string, string>; hint?: string }
  | { type: 'PROPOSAL_FIELDS'; proposalId: string }
  | { type: 'LIST_RECORD_SCHEMAS'; portalId: string }
  | { type: 'LIST_PROPOSALS' }
  // Every frame instance of content.ts announces itself on load — see
  // messaging/frame-registry.ts's doc comment. sender.tab.id/sender.frameId
  // (not fields on the message itself) identify WHICH frame announced.
  | { type: 'FRAME_ANNOUNCE'; url: string; isTop: boolean };

// Defense-in-depth: same rationale as content.ts's identical check — this
// listener is already platform-scoped to same-extension senders (no
// `externally_connectable`), but it accepts privileged commands (START_RUN
// submits a live form) from both the content script and the popup, so
// `sender.id` is verified explicitly rather than relying solely on that
// implicit scoping.
chrome.runtime.onMessage.addListener((message: Message, sender, sendResponse) => {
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
    case 'GET_LEARN_STATUS':
      return { ok: true, status: await getLearnStatus(message.tabId) };
    case 'STOP':
      return stopRun(message.tabId);
    case 'DRY_RUN':
      return dryRunProposal(message);
    case 'PROPOSAL_FIELDS':
      return proposalFields(message.proposalId);
    case 'LIST_RECORD_SCHEMAS': {
      const data = (await getJson(`${BACKEND}/record-schema/${message.portalId}`)) as { csvs?: string[] };
      return { ok: true, csvs: data.csvs ?? [] };
    }
    case 'LIST_PROPOSALS': {
      const data = (await getJson(`${BACKEND}/proposals?status=proposed`)) as { proposals?: unknown };
      return { ok: true, proposals: data.proposals ?? [] };
    }
    case 'FRAME_ANNOUNCE': {
      const tabId = sender.tab?.id;
      const frameId = sender.frameId;
      if (tabId === undefined || frameId === undefined) return { ok: false };
      registerFrame(tabId, frameId, { url: message.url, isTop: message.isTop });
      return { ok: true };
    }
    default:
      return { ok: false, error: 'unknown message type' };
  }
}

async function startRun(message: Extract<Message, { type: 'START_RUN' }>): Promise<unknown> {
  const { tabId, portalId, formId, recordId, dryRun } = message;

  // Checked-and-set BEFORE any await — see runningTabs's own comment below.
  // Without this, two overlapping START_RUN calls for one tab (e.g. a
  // double-click, or a popup reopened after its client-side timeout gave up
  // on a still-in-flight run — see popup.ts) can both reach the submit-click
  // branch below, which is exactly the double-submit §3.3/§5.1 exist to
  // prevent.
  if (runningTabs.has(tabId)) {
    return { ok: false, alreadyRunning: true, error: 'A run is already in progress for this tab.' };
  }
  runningTabs.add(tabId);

  try {
    // Fetch everything before touching the page, so a missing recipe/record fails
    // cleanly rather than half-way through a form.
    const recipe = (await getJson(`${BACKEND}/recipes/${portalId}/${formId}`)) as Recipe;
    const record = (await getJson(`${BACKEND}/records/${portalId}/${formId}/${recordId}`)) as Record<string, unknown>;

    console.log(
      `[background] run starting — ${portalId}/${formId} v${recipe.version} · ${recordId} · ${dryRun ? 'DRY RUN' : 'LIVE SUBMIT'} · synthetic`,
    );

    await setActiveRun(tabId, { portalId, formId, recordId, dryRun, recipe, phase: 'filling' });

    return await runFillAndSubmit(tabId, portalId, formId, recordId, dryRun, recipe, record);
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
  recipe: Recipe,
  record: Record<string, unknown>,
): Promise<unknown> {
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
      const valueSteps = recipe.steps.filter((s) => s.action === 'combobox' || s.action === 'fill' || s.action === 'select-by-click' || s.action === 'select-many');
      for (const step of valueSteps) {
        // Activation steps carry a fixed value (activateWith) to reveal gated fields;
        // normal steps read the record.
        const value = step.activateWith ?? (step.bindsTo ? String(record[step.bindsTo] ?? '') : '');

        // Conditional field (required:false): fill only if the form actually
        // shows it. External Person / Internal Person swap on Source — the other
        // is absent, and an absent optional field is a skip, not a failure. An
        // activation step is always driven (it is what makes the gated fields appear).
        if (step.required === false && !step.activateWith && !(await fieldPresent(dom, step.locator.primary, wait))) {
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
              : step.action === 'select-many'
                ? await runSelectManyStrategy(step, value, io)
                : step.strategy === 'otp-split'
                  ? await runOtpStrategy(step, value, io)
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

    // 3. Repeat groups (line-item tables) — a SEPARATE orchestration from the
    //    flat valueSteps loop above (see shared/widget-strategies.ts's
    //    fillRepeatGroup doc comment): one call per recipe.repeatGroups[]
    //    entry, over the SAME messagingDomBridge, so a row-scoped write is
    //    driven through the identical synthetic-input path the flat steps use.
    if (recipe.repeatGroups.length > 0) {
      const dom = messagingDomBridge(tabId);
      for (const group of recipe.repeatGroups) {
        const rows = await fillRepeatGroup(group, record, { trusted: null, dom, wait });
        for (const row of rows) {
          const merged: StepResult = { id: row.id, action: row.action as StepResult['action'], ok: row.ok, value: row.value, note: row.note };
          const i = result.steps.findIndex((s) => s.id === row.id);
          if (i >= 0) result.steps[i] = merged;
          else result.steps.push(merged);
        }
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

// --- design-time learning (§4) ---------------------------------------------

interface LearnStatus {
  phase: 'running' | 'done' | 'error';
  startedAt: number;
  portalId: string;
  formId: string;
  progress: string[];
  outcome?: LearnOutcome;
  error?: string;
}

const learnKey = (tabId: number): string => `learn:${tabId}`;

// Cancellation tokens, keyed by the form tab. A STOP flips `stopped`; the learn
// orchestrator and the dry-run check it between every step and bail out safely
// (the live form is left as-is — nothing is ever submitted). In-memory is fine: if
// the worker is killed the run dies anyway. A learn and a dry-run never run on the
// same tab at once, so one token per tab aborts whichever is active.
const cancelTokens = new Map<number, { stopped: boolean }>();
function freshToken(tabId: number): { stopped: boolean } {
  const t = { stopped: false };
  cancelTokens.set(tabId, t);
  return t;
}

// A learn and a dry-run must never run concurrently on the same tab — both
// drive/click/revert the SAME live DOM, and both would race to overwrite each
// other's chrome.storage.session status with no ordering guarantee. Checked
// and set synchronously (no `await` between the `has` and the `add`), so two
// START_LEARN/DRY_RUN messages arriving back-to-back for one tab can never
// both pass: JS has no preemption between them.
const runningTabs = new Set<number>();

async function stopRun(tabId: number): Promise<unknown> {
  const t = cancelTokens.get(tabId);
  if (t) t.stopped = true;
  const status = await getLearnStatus(tabId);
  if (status && status.phase === 'running') {
    status.phase = 'error';
    status.error = 'Stopped by operator';
    status.progress.push('■ Stop requested — halting after the current step…');
    await setLearnStatus(tabId, status);
  }
  console.log(`[stop] requested for tab ${tabId}`);
  return { ok: true, stopped: Boolean(t) };
}

async function setLearnStatus(tabId: number, status: LearnStatus): Promise<void> {
  await chrome.storage.session.set({ [learnKey(tabId)]: status });
}

async function getLearnStatus(tabId: number): Promise<LearnStatus | null> {
  const stored = await chrome.storage.session.get(learnKey(tabId));
  return (stored[learnKey(tabId)] as LearnStatus | undefined) ?? null;
}

// Kick off a learn run and return immediately — learning takes far longer than the
// popup's message timeout, so progress is streamed into session storage and the
// popup polls GET_LEARN_STATUS. Nothing is ever submitted; the result is a PROPOSAL
// queued for a human to ratify (§4.1 step 5).
async function startLearn(message: Extract<Message, { type: 'START_LEARN' }>): Promise<unknown> {
  const { tabId, portalId, formId, csv, hint, missed, deepExplore, priorResults } = message;

  // Checked-and-set BEFORE any await — see the comment on `runningTabs`.
  if (runningTabs.has(tabId)) {
    return { ok: false, alreadyRunning: true, error: 'A learn or dry-run is already in progress for this tab.' };
  }
  runningTabs.add(tabId);

  const status: LearnStatus = { phase: 'running', startedAt: Date.now(), portalId, formId, progress: [] };
  await setLearnStatus(tabId, status);
  const token = freshToken(tabId);

  const onProgress = (line: string): void => {
    status.progress.push(line);
    console.log(`[learn] ${line}`);
    void setLearnStatus(tabId, status);
  };

  // Run in the background (not awaited by this handler) so START_LEARN returns fast.
  void (async (): Promise<void> => {
    try {
      const outcome = await learnForm({ tabId, portalId, formId, csv: csv ?? null, hint, missed, deepExplore, priorResults, onProgress, signal: token });
      // If a stop landed while finishing, keep the 'error: Stopped' status set by stopRun.
      if (token.stopped) return;
      status.phase = outcome.ok ? 'done' : 'error';
      status.outcome = outcome;
      if (!outcome.ok) status.error = outcome.error;
      await setLearnStatus(tabId, status);
      console.log(`[learn] finished — ${outcome.ok ? `proposal ${outcome.proposalId}` : `error: ${outcome.error}`}`);
    } catch (error) {
      status.phase = 'error';
      status.error = error instanceof Error ? error.message : String(error);
      await setLearnStatus(tabId, status);
      console.error('[learn] crashed:', status.error);
    } finally {
      runningTabs.delete(tabId);
    }
  })();

  return { ok: true, started: true };
}

interface Ctrl { locator: string; widgetClass: string; accessibleName?: string; options?: string[] }
interface ProposalDoc { draft: DraftRecipe; model?: { controls?: Ctrl[] } }

async function loadProposal(proposalId: string): Promise<ProposalDoc> {
  return (await getJson(`${BACKEND}/proposals/${encodeURIComponent(proposalId)}`)) as ProposalDoc;
}

// Build the sample-value field descriptors from a proposal's bound steps (widget
// class + options let the generator pick a REAL option for dropdowns).
function fieldsOf(p: ProposalDoc): Array<{ field: string; widgetClass: string; name?: string; options?: string[] }> {
  const byLoc = new Map((p.model?.controls ?? []).map((c) => [c.locator, c]));
  return p.draft.steps
    .filter((s) => s.bindsTo)
    .map((s) => {
      const c = byLoc.get(s.locator.primary);
      return { field: s.bindsTo as string, widgetClass: c?.widgetClass ?? 'text', ...(c?.accessibleName ? { name: c.accessibleName } : {}), ...(c?.options?.length ? { options: c.options } : {}) };
    });
}

// The editable value list for a proposal: each bound field + a suggested value
// (AI/deterministic), so the operator can review/edit before dry-running.
async function proposalFields(proposalId: string): Promise<unknown> {
  try {
    const p = await loadProposal(proposalId);
    const fields = fieldsOf(p);
    let values: Record<string, string> = {};
    try {
      const reply = (await postJson(`${BACKEND}/sample-values`, { fields })) as { ok: boolean; values?: Record<string, string> };
      values = reply.values ?? {};
    } catch {
      /* no key/backend — empty suggestions, still editable */
    }
    return { ok: true, fields: fields.map((f) => ({ field: f.field, name: f.name ?? f.field, widgetClass: f.widgetClass, value: values[f.field] ?? '' })) };
  } catch (error) {
    return { ok: false, error: `could not load proposal fields: ${error instanceof Error ? error.message : String(error)}` };
  }
}

// On-demand dry-run: re-fill the live form for a queued proposal. Uses the operator's
// EDITED values when provided; otherwise generates fake values (AI/deterministic,
// snapped to real options, hint-aware). The operator watches the fill; never submits.
async function dryRunProposal(message: Extract<Message, { type: 'DRY_RUN' }>): Promise<unknown> {
  const { tabId, proposalId, values, hint } = message;

  // Checked-and-set BEFORE any await — see the comment on `runningTabs`.
  if (runningTabs.has(tabId)) {
    return { ok: false, alreadyRunning: true, error: 'A learn or dry-run is already in progress for this tab.' };
  }
  runningTabs.add(tabId);

  try {
    let proposal: ProposalDoc;
    try {
      proposal = await loadProposal(proposalId);
    } catch (error) {
      return { ok: false, error: `could not load proposal: ${error instanceof Error ? error.message : String(error)}` };
    }
    const draft = proposal.draft;

    let record: Record<string, string> = {};
    if (values && Object.keys(values).length > 0) {
      record = values; // operator-edited values win — exactly what they typed
    } else {
      try {
        const reply = (await postJson(`${BACKEND}/sample-values`, { fields: fieldsOf(proposal), hint })) as { ok: boolean; values?: Record<string, string> };
        record = reply.values ?? {};
      } catch {
        /* no values — dryFillDraft still exercises activation/clicks */
      }
    }

    try {
      const dom = messagingDomBridge(tabId);
      const tr = makeTracer(`dryrun/${proposalId}`);
      const token = freshToken(tabId);
      tr.step('dry-run', `on-demand dry-run of ${proposalId}`, { fields: Object.keys(record).length, edited: Boolean(values && Object.keys(values).length) });
      const result = await dryFillDraft(draft, record, tabId, dom, tr, token);
      tr.step('dry-run', `${result.held}/${result.total} held${token.stopped ? ' (stopped)' : ''}`, undefined, result.held === result.total ? 'ok' : 'warn');
      return { ok: true, result, stopped: token.stopped };
    } catch (error) {
      return { ok: false, error: `dry-run failed: ${error instanceof Error ? error.message : String(error)}` };
    }
  } finally {
    runningTabs.delete(tabId);
  }
}

// --- backend ---------------------------------------------------------------

async function postJson(url: string, body: unknown): Promise<unknown> {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`Backend returned ${response.status} for ${url}`);
  return response.json();
}

async function getJson(url: string): Promise<unknown> {
  console.log('[background] GET', url);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Backend returned ${response.status} for ${url}`);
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
