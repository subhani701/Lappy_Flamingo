// The popup — the operator's control panel and the only reporting surface
// (§9.1). Nothing runs on its own; a record is filled because a person chose it
// and pressed a button. The result is shown here, not on the page.

import type { StepResult } from '../runtime/monitor.js';

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing element #${id}`);
  return node as T;
}

const els = {
  conn: el<HTMLSpanElement>('conn'),
  connText: el<HTMLSpanElement>('conn-text'),
  context: el<HTMLDivElement>('context'),
  contextBadge: el<HTMLDivElement>('context-badge'),
  portalName: el<HTMLDivElement>('portal-name'),
  formName: el<HTMLDivElement>('form-name'),
  form: el<HTMLSelectElement>('form'),
  formCount: el<HTMLSpanElement>('form-count'),
  record: el<HTMLSelectElement>('record'),
  recordCount: el<HTMLSpanElement>('record-count'),
  mode: el<HTMLDivElement>('mode'),
  modeText: el<HTMLSpanElement>('mode-text'),
  modeWhy: el<HTMLParagraphElement>('mode-why'),
  live: el<HTMLInputElement>('live'),
  go: el<HTMLButtonElement>('go'),
  result: el<HTMLDivElement>('result'),
  resultHead: el<HTMLDivElement>('result-head'),
  resultConf: el<HTMLDivElement>('result-conf'),
  resultReason: el<HTMLDivElement>('result-reason'),
  resultSteps: el<HTMLUListElement>('result-steps'),
  footer: el<HTMLElement>('footer'),
  // design-time launchers (the workspaces live in their own tabs)
  learnOpen: el<HTMLButtonElement>('learn-open'),
  reviewOpen: el<HTMLButtonElement>('review-open'),
  reviewCount: el<HTMLSpanElement>('review-count'),
};

interface ResultView {
  phase: string;
  confirmation?: string;
  reason?: string;
  steps?: StepResult[];
}

interface RecordSummary {
  recordId: string;
  label: string;
}

// One committed recipe, as the backend lists it (§9.4). The FORM list is fully
// data-driven from the recipe store — a freshly-ratified recipe shows up on the
// next popup open with no extension reload.
interface RecipeSummary {
  portalId: string;
  formId: string;
  formName: string;
  version: number;
  steps: number;
}

// The ONLY hand-maintained table: which portal a host belongs to (identity +
// display), rarely changes. The forms within it are dynamic.
interface Portal {
  portalId: string;
  name: string;
  badge: string;
}
const PORTAL_BY_HOST: Record<string, Portal> = {
  'automation.voltusfreight.net': { portalId: 'automation-voltusfreight-net', name: 'Voltus Freight', badge: 'V' },
  'localhost:3000': { portalId: 'calogi', name: 'CALOGI', badge: 'C' },
  'www.calogi.com': { portalId: 'calogi', name: 'CALOGI', badge: 'C' },
};

// Universal mode: any http/https page is treatable as a portal. Known hosts use
// their curated entry; any other host derives a portal id from its hostname
// (booking.acme.com → booking-acme-com), the folder its proposals/recipes live in.
function resolvePortal(url: string): Portal | null {
  let host: string;
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null; // skip chrome://, about:, etc.
    host = u.host;
  } catch {
    return null;
  }
  const known = PORTAL_BY_HOST[host];
  if (known) return known;
  const portalId = host.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'portal';
  const name = host.replace(/^www\./, '');
  return { portalId, name, badge: (name[0] ?? '?').toUpperCase() };
}

let activeTabId: number | null = null;
let portal: Portal | null = null;
let forms: RecipeSummary[] = [];
let selected: RecipeSummary | null = null;

// Never leave the popup silently spinning — any failure in start() surfaces.
void start().catch((error: unknown) => {
  setConn(false, 'error');
  els.record.innerHTML = '<option>error</option>';
  els.record.disabled = true;
  els.go.disabled = true;
  els.footer.textContent = 'Popup error: ' + (error instanceof Error ? error.message : String(error));
});

async function start(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTabId = tab?.id ?? null;
  portal = tab?.url ? resolvePortal(tab.url) : null;

  // Reviewing proposals is portal-independent — always show the pending count.
  void loadReviewCount();

  if (!portal) {
    setConn(false, 'no portal');
    els.context.classList.add('unknown');
    els.contextBadge.textContent = '!';
    els.portalName.textContent = 'Unsupported page';
    els.formName.textContent = 'Open a supported portal form to begin';
    els.form.innerHTML = '<option>—</option>';
    els.form.disabled = true;
    els.record.innerHTML = '<option>—</option>';
    els.record.disabled = true;
    els.go.disabled = true;
    return;
  }

  els.context.classList.remove('unknown');
  els.contextBadge.textContent = portal.badge;
  els.portalName.textContent = portal.name;
  els.formName.textContent = 'Loading forms…';

  await loadForms();
  await showLastResult();
  await warnIfRunInProgress();
  setupDesignTimeLaunchers();
}

// The popup closes on blur (there is no way to keep it open — Chrome's own
// documented behavior) and START_RUN has no polling/reattach channel like
// START_LEARN does, so a run that outlives the popup can't be resumed here.
// What CAN be done, and matters most: tell the operator plainly that one is
// still going, and keep the Go button disabled so they can't be confused by
// (or lean on) the background's own alreadyRunning rejection.
async function warnIfRunInProgress(): Promise<void> {
  const reply = (await send({ type: 'GET_ACTIVE_RUN' })) as { ok: boolean; run?: { phase?: string } | null };
  if (!reply.ok || !reply.run) return;
  if (reply.run.phase === 'filling' || reply.run.phase === 'submitted') {
    els.go.disabled = true;
    els.footer.textContent = 'A run is already in progress for this tab from an earlier popup — wait for it to finish, then reopen.';
  }
}

// --- design-time launchers (open the full-tab workspaces) -------------------

// "Teach a new form" opens the Learning Workspace in its own tab, carrying the
// context it needs: which tab holds the live form, and which portal it is.
function setupDesignTimeLaunchers(): void {
  const ready = Boolean(portal) && activeTabId !== null;
  els.learnOpen.disabled = !ready;
  els.learnOpen.title = ready ? '' : 'Open a supported portal form in this tab first';
}

els.learnOpen.addEventListener('click', () => {
  if (!portal || activeTabId === null) return;
  const path = `learn.html?formTab=${activeTabId}&portal=${encodeURIComponent(portal.portalId)}&portalName=${encodeURIComponent(portal.name)}`;
  void openInPanel(path);
});

els.reviewOpen.addEventListener('click', () => {
  void openInPanel('review.html');
});

// Open a page in the extension's SIDE PANEL — docked beside the form in the same
// window, so the form stays visible and the UI never leaves the extension. The
// panel persists while you click the page (a popup would close). Falls back to a
// window on Chrome builds without the sidePanel API.
async function openInPanel(path: string): Promise<void> {
  try {
    const win = await chrome.windows.getCurrent();
    await chrome.sidePanel.setOptions({ path, enabled: true });
    await chrome.sidePanel.open(win.id !== undefined ? { windowId: win.id } : { tabId: activeTabId! });
    window.close(); // hand off to the panel
  } catch {
    await chrome.windows.create({ url: chrome.runtime.getURL(path), type: 'popup', width: 840, height: 940, focused: true });
  }
}

// Pending-proposal count on the review button (portal-independent).
async function loadReviewCount(): Promise<void> {
  const props = (await send({ type: 'LIST_PROPOSALS' })) as { ok: boolean; proposals?: unknown[] };
  const n = props.ok && props.proposals ? props.proposals.length : 0;
  els.reviewCount.textContent = n ? ` (${n})` : '';
}

// Fetch the committed recipes and show the ones for this portal. Runs on every
// popup open, so a freshly-ratified recipe appears with no extension reload.
async function loadForms(): Promise<void> {
  const reply = (await send({ type: 'LIST_RECIPES' })) as { ok: boolean; recipes?: RecipeSummary[]; error?: string };

  if (!reply.ok || !reply.recipes) {
    setConn(false, 'backend off');
    els.form.innerHTML = '<option>could not load</option>';
    els.form.disabled = true;
    els.record.innerHTML = '<option>—</option>';
    els.record.disabled = true;
    els.go.disabled = true;
    const err = reply.error ?? '';
    els.footer.textContent = /fetch|network|econnrefused|failed/i.test(err)
      ? 'Backend not reachable on :4000 — run  cd backend && npm start'
      : err || 'Could not load recipes.';
    return;
  }

  setConn(true, 'ready');
  forms = reply.recipes.filter((r) => r.portalId === portal!.portalId);

  if (forms.length === 0) {
    els.form.innerHTML = '<option>no recipes yet</option>';
    els.form.disabled = true;
    els.formCount.textContent = '';
    els.formName.textContent = 'No ratified recipe for this portal';
    els.record.innerHTML = '<option>—</option>';
    els.record.disabled = true;
    els.go.disabled = true;
    els.footer.textContent = 'Ratify a recipe (npm run ratify) and reopen — it appears here automatically.';
    return;
  }

  els.form.disabled = false;
  els.formCount.textContent = `${forms.length} available`;
  els.form.innerHTML = forms.map((r, i) => `<option value="${i}">${escapeHtml(r.formName)} · v${r.version}</option>`).join('');
  await selectForm(0);
}

async function selectForm(index: number): Promise<void> {
  selected = forms[index] ?? null;
  if (!selected) return;
  els.formName.textContent = `${selected.formName} · ${selected.steps} steps`;
  await loadRecords();
}

els.form.addEventListener('change', () => {
  hideResult();
  void selectForm(Number(els.form.value));
});

async function loadRecords(): Promise<void> {
  if (!selected) return;
  const reply = (await send({ type: 'LIST_RECORDS', portalId: selected.portalId, formId: selected.formId })) as {
    ok: boolean;
    records?: RecordSummary[];
    error?: string;
  };

  if (!reply.ok || !reply.records) {
    setConn(false, 'backend off');
    els.record.innerHTML = '<option>could not load records</option>';
    els.record.disabled = true;
    els.go.disabled = true;
    const err = reply.error ?? '';
    els.footer.textContent = /fetch|network|econnrefused|failed/i.test(err)
      ? 'Backend not reachable on :4000 — run  cd backend && npm start'
      : err || 'Could not load records.';
    return;
  }

  setConn(true, 'ready');

  if (reply.records.length === 0) {
    els.record.innerHTML = '<option>no matching records</option>';
    els.record.disabled = true;
    els.go.disabled = true;
    els.recordCount.textContent = '';
    els.footer.textContent = 'No CSV row supplies this form’s fields.';
    return;
  }

  els.record.disabled = false;
  els.go.disabled = false;
  els.recordCount.textContent = `${reply.records.length} available`;
  els.record.innerHTML = reply.records
    .map((r) => `<option value="${escapeAttr(r.recordId)}">${escapeHtml(r.label)}</option>`)
    .join('');
}

function setConn(ok: boolean, text: string): void {
  els.conn.classList.toggle('off', !ok);
  els.connText.textContent = text;
}

// OFF = dry run (safe default); ON = arm a real submit.
els.live.addEventListener('change', () => {
  const live = els.live.checked;
  els.modeText.innerHTML = live
    ? 'Live submit<small>Fills the form AND presses submit</small>'
    : 'Dry run<small>Fill only — nothing is submitted</small>';
  els.modeWhy.textContent = live
    ? 'Fills the form AND presses Submit. This creates a real, binding record. There is no undo except the portal’s own cancel process.'
    : 'Fills the form and stops. Nothing is submitted. These portals have no test mode — a submitted record is real and binding (§7.3).';
  els.mode.classList.toggle('armed', live);
  els.go.classList.toggle('armed', live);
  els.go.textContent = live ? 'Fill and submit' : 'Fill form';
});

els.go.addEventListener('click', async () => {
  if (activeTabId === null || selected === null) return;

  const live = els.live.checked;
  els.go.disabled = true;
  els.go.textContent = 'Working…';
  hideResult();

  // The operator fills entirely with synthetic input from the content script —
  // no debugger, no special permission, no "being debugged" banner.
  // START_RUN answers with the FULL final result over one message round trip
  // (not fire-and-forget like START_LEARN) — its own submit-actionability
  // poll loop alone can run up to 30s, plus fill time, so it needs a much
  // longer client-side timeout than the default (backend-call-sized) one.
  const reply = (await send(
    {
      type: 'START_RUN',
      tabId: activeTabId,
      portalId: selected.portalId,
      formId: selected.formId,
      recordId: els.record.value,
      dryRun: !live,
    },
    45000,
  )) as { ok: boolean; result?: ResultView; error?: string; alreadyRunning?: boolean };

  els.go.disabled = false;
  els.go.textContent = live ? 'Fill and submit' : 'Fill form';

  if (!reply.ok || !reply.result) {
    renderResult({ phase: 'error', reason: reply.error ?? 'could not run' });
    return;
  }
  renderResult(reply.result);
});

// On reopen after a submit, show the stored outcome.
async function showLastResult(): Promise<void> {
  const reply = (await send({ type: 'GET_LAST_RESULT', tabId: activeTabId })) as {
    ok: boolean;
    result?: { result: ResultView };
  };
  if (reply.ok && reply.result) {
    renderResult(reply.result.result);
    els.footer.textContent = 'Showing the last run in this tab.';
  }
}

// --- rendering -------------------------------------------------------------

function renderResult(r: ResultView): void {
  const steps = r.steps ?? [];
  const okCount = steps.filter((s) => s.ok).length;

  els.result.className = 'result show ' + tone(r.phase);
  const stat = steps.length > 0 ? `<span class="stat">${okCount}/${steps.length}</span>` : '';
  els.resultHead.innerHTML = `<span>${escapeHtml(heading(r))}</span>${stat}`;

  els.resultConf.style.display = r.phase === 'confirmed' ? 'block' : 'none';
  if (r.phase === 'confirmed') els.resultConf.textContent = r.confirmation ?? '';

  els.resultReason.style.display = r.reason ? 'block' : 'none';
  els.resultReason.textContent = r.reason ?? '';

  els.resultSteps.innerHTML = steps
    .map(
      (s) => `
      <li>
        <span class="mark ${s.ok ? 'ok' : 'no'}">${s.ok ? '✓' : '✕'}</span>
        <span class="name">${escapeHtml(s.id)}</span>
        ${s.drift ? '<span class="drift">drift</span>' : ''}
        <span class="val">${escapeHtml(s.ok ? (s.value ?? '') : (s.note ?? 'failed'))}</span>
      </li>`,
    )
    .join('');
}

function tone(phase: string): string {
  if (phase === 'confirmed' || phase === 'filled') return 'ok';
  if (phase === 'submitted' || phase === 'unknown') return 'warn';
  return 'bad';
}

function heading(r: ResultView): string {
  const filled = (r.steps ?? []).filter((s) => s.ok).length;
  switch (r.phase) {
    case 'filled':
      return `Form filled — ${filled} fields, nothing submitted`;
    case 'submitted':
      return 'Submitted — verifying…';
    case 'confirmed':
      return 'Record confirmed';
    case 'failed':
      return 'Submitted, but not confirmed';
    case 'unknown':
      return 'Outcome unknown — check manually';
    case 'halted':
      return 'Halted before submit';
    default:
      return 'Could not run';
  }
}

function hideResult(): void {
  els.result.className = 'result';
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
function escapeAttr(value: string): string {
  return escapeHtml(value);
}

// A hung backend or an unloaded service worker must not spin the popup forever:
// resolve with a clear error after a timeout, and translate lastError.
function send(message: unknown, timeoutMs = 8000): Promise<unknown> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: unknown): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(
      () => finish({ ok: false, error: 'Background did not respond in time — reload the extension (chrome://extensions).' }),
      timeoutMs,
    );
    chrome.runtime.sendMessage(message, (reply: unknown) => {
      if (chrome.runtime.lastError) {
        finish({ ok: false, error: chrome.runtime.lastError.message ?? 'no response from background' });
        return;
      }
      finish(reply ?? { ok: false, error: 'no response from background' });
    });
  });
}
