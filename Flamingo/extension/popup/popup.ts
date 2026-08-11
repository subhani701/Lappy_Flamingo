// The popup — the operator's control panel and the only reporting surface
// (§9.1). Nothing runs on its own; a record is filled because a person chose it
// and pressed a button. The result is shown here, not on the page.

import type { StepResult } from '../runtime/monitor/index.js';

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
  learnToggle: el<HTMLButtonElement>('learn-toggle'),
  learnPanel: el<HTMLDivElement>('learn-panel'),
  learnPortal: el<HTMLInputElement>('learn-portal'),
  learnForm: el<HTMLInputElement>('learn-form'),
  learnSchema: el<HTMLTextAreaElement>('learn-schema'),
  learnGo: el<HTMLButtonElement>('learn-go'),
  coverage: el<HTMLDivElement>('coverage'),
  coverageHead: el<HTMLDivElement>('coverage-head'),
  coverageBody: el<HTMLDivElement>('coverage-body'),
  aiValues: el<HTMLDivElement>('ai-values'),
  aiValuesList: el<HTMLDivElement>('ai-values-list'),
  aiDryrunGo: el<HTMLButtonElement>('ai-dryrun-go'),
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

interface Portal {
  portalId: string;
  name: string;
  badge: string;
}
// OPTIONAL display overrides — nicer name/badge for known hosts. NOT a gate: any host resolves to
// a portal via `portalFor` below, so Flamingo works on ANY portal with zero config.
const HOST_DISPLAY: Record<string, { name: string; badge: string }> = {
  'automation.voltusfreight.net': { name: 'Voltus Freight', badge: 'V' },
  'www.calogi.com': { name: 'CALOGI', badge: 'C' },
};

// Derive a stable portalId from any host — the SAME slug the runner/portals/ tree uses
// (host, lowercased, non-alphanumerics → '-'). e.g. "automation.voltusfreight.net" →
// "automation-voltusfreight-net". Universal: no per-portal table needed.
function portalIdFromHost(host: string): string {
  return host.toLowerCase().replace(/:/g, '-').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
function portalFor(url: string): Portal | null {
  let host: string;
  try {
    host = new URL(url).host;
  } catch {
    return null;
  }
  if (!host) return null;
  const display = HOST_DISPLAY[host];
  return {
    portalId: portalIdFromHost(host),
    name: display?.name ?? host,
    badge: display?.badge ?? (host.replace(/^www\./, '')[0] ?? '?').toUpperCase(),
  };
}

let activeTabId: number | null = null;
let portal: Portal | null = null;
let forms: RecipeSummary[] = [];
let selected: RecipeSummary | null = null;

// The just-learned, not-yet-ratified draft from a NO-CSV teach pass, kept
// only in memory so "dry-run with these values" can fill it without needing
// the backend's recipe store (a draft isn't ratified yet, so it isn't there).
let lastDraft: unknown = null;
let lastLearnPortalId = '';
let lastLearnFormId = '';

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
  portal = tab?.url ? portalFor(tab.url) : null;

  if (!portal) {
    setConn(false, 'no portal');
    els.context.classList.add('unknown');
    els.contextBadge.textContent = '!';
    els.portalName.textContent = 'No portal page';
    els.formName.textContent = 'Open a portal form in this tab to begin';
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
  els.learnPortal.value = portal.portalId;

  await loadForms();
  await showLastResult();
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
      ? 'Backend not reachable on :4100 — run  cd backend && npm start'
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
      ? 'Backend not reachable on :4100 — run  cd backend && npm start'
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
  const reply = (await send({
    type: 'START_RUN',
    tabId: activeTabId,
    portalId: selected.portalId,
    formId: selected.formId,
    recordId: els.record.value,
    dryRun: !live,
  })) as { ok: boolean; result?: ResultView; error?: string };

  els.go.disabled = false;
  els.go.textContent = live ? 'Fill and submit' : 'Fill form';

  if (!reply.ok || !reply.result) {
    renderResult({ phase: 'error', reason: reply.error ?? 'could not run' });
    return;
  }
  renderResult(reply.result);
});

// --- design-time (learn) -----------------------------------------------------
// Extension-native learning (§4.1 steps 1-3): capture happens in THIS tab's
// content script, binding via the backend's existing /map-model endpoint —
// the same pipeline runner/src/learning/learn2.ts uses, just triggered from
// the popup instead of a CDP-connected CLI.

els.learnToggle.addEventListener('click', () => {
  const open = els.learnPanel.classList.toggle('open');
  els.learnToggle.classList.toggle('open', open);
  els.learnToggle.setAttribute('aria-expanded', String(open));
});

interface CoverageView {
  csvColumns: number;
  mappedColumns: number;
  pending: { column: string; reason: string }[];
  unmatched: { column: string; reason: string }[];
  locatorIssues: { column: string; reason: string }[];
  coveragePct: number;
  threshold: number;
  passed: boolean;
}

function parseSchema(raw: string): { field: string; type: string }[] {
  return raw
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((field) => ({ field, type: 'string' }));
}

interface SynthValueView {
  controlId: string;
  column: string;
  value: string;
}

els.learnGo.addEventListener('click', async () => {
  if (activeTabId === null) return;
  const portalId = els.learnPortal.value.trim();
  const formId = els.learnForm.value.trim();
  const recordSchema = parseSchema(els.learnSchema.value);

  if (!portalId || !formId) {
    renderCoverage(null, 'Enter both a portalId and a formId first.');
    return;
  }
  // An empty schema is not an error — it means "no CSV yet", which the
  // background takes as a signal to ask AI to invent sample values instead
  // of proposing bindings against columns that don't exist.

  els.learnGo.disabled = true;
  els.learnGo.textContent = 'Teaching…';
  hideAiValues();

  // Capture + an LLM call (binding, or value synthesis with no schema) — needs
  // more headroom than a plain fill.
  const reply = (await send(
    { type: 'START_LEARN', tabId: activeTabId, portalId, formId, recordSchema },
    45000,
  )) as { ok: boolean; coverage?: CoverageView; draft?: unknown; synthValues?: SynthValueView[]; noData?: boolean; error?: string; alreadyRunning?: boolean };

  els.learnGo.disabled = false;
  els.learnGo.textContent = 'Teach this form';

  if (!reply.ok) {
    renderCoverage(reply.coverage ?? null, reply.error ?? (reply.alreadyRunning ? 'A run or learn pass is already in progress in this tab.' : 'Learning failed.'));
    return;
  }

  if (reply.noData && reply.synthValues && reply.draft) {
    els.coverage.classList.remove('show');
    lastDraft = reply.draft;
    lastLearnPortalId = portalId;
    lastLearnFormId = formId;
    renderAiValues(reply.synthValues);
    return;
  }

  renderCoverage(reply.coverage ?? null);
});

function renderAiValues(values: SynthValueView[]): void {
  els.aiValues.classList.add('show');
  els.aiValuesList.innerHTML = values
    .map(
      (v, i) => `
      <div class="ai-value-row">
        <label for="av-${i}" title="${escapeAttr(v.column)}">${escapeHtml(v.column)}</label>
        <input type="text" id="av-${i}" data-control-id="${escapeAttr(v.controlId)}" data-column="${escapeAttr(v.column)}" value="${escapeAttr(v.value)}" />
      </div>`,
    )
    .join('');
}

function hideAiValues(): void {
  els.aiValues.classList.remove('show');
  els.aiValuesList.innerHTML = '';
  lastDraft = null;
}

function collectAiValues(): SynthValueView[] {
  return Array.from(els.aiValuesList.querySelectorAll('input')).map((input) => ({
    controlId: input.dataset['controlId'] ?? '',
    column: input.dataset['column'] ?? '',
    value: input.value,
  }));
}

els.aiDryrunGo.addEventListener('click', async () => {
  if (activeTabId === null || !lastDraft) return;
  const values = collectAiValues();

  els.aiDryrunGo.disabled = true;
  els.aiDryrunGo.textContent = 'Running…';
  hideResult();

  const reply = (await send({
    type: 'START_RUN_ADHOC',
    tabId: activeTabId,
    portalId: lastLearnPortalId,
    formId: lastLearnFormId,
    recipe: lastDraft,
    values,
  })) as { ok: boolean; result?: ResultView; error?: string };

  els.aiDryrunGo.disabled = false;
  els.aiDryrunGo.textContent = 'Dry-run with these values';

  if (!reply.ok || !reply.result) {
    renderResult({ phase: 'error', reason: reply.error ?? 'could not run' });
    return;
  }
  renderResult(reply.result);
});

function renderCoverage(c: CoverageView | null, error?: string): void {
  els.coverage.classList.add('show');
  if (error) {
    els.coverage.className = 'coverage show bad';
    els.coverageHead.textContent = 'Could not learn this form';
    els.coverageBody.innerHTML = `<div>${escapeHtml(error)}</div>`;
    return;
  }
  if (!c) {
    els.coverage.className = 'coverage show bad';
    els.coverageHead.textContent = 'No coverage report';
    els.coverageBody.innerHTML = '';
    return;
  }
  els.coverage.className = 'coverage show ' + (c.passed ? 'ok' : 'bad');
  els.coverageHead.textContent = c.passed ? 'Coverage gate passed — draft saved for review' : 'Coverage gate not met — draft saved for review';
  const rows = [
    `<div><span>CSV columns</span><span>${c.csvColumns}</span></div>`,
    `<div><span>Mapped</span><span>${c.mappedColumns}</span></div>`,
    `<div><span>Pending</span><span>${c.pending.length}</span></div>`,
    `<div><span>Unmatched</span><span>${c.unmatched.length}</span></div>`,
    `<div><span>Locator issues</span><span>${c.locatorIssues.length}</span></div>`,
    `<div><span>Coverage</span><span>${(c.coveragePct * 100).toFixed(0)}% (need ${(c.threshold * 100).toFixed(0)}%)</span></div>`,
  ];
  if (c.unmatched.length > 0) {
    rows.push(`<div class="muted">Unmatched: ${c.unmatched.map((u) => escapeHtml(u.column)).join(', ')}</div>`);
  }
  els.coverageBody.innerHTML = rows.join('');
}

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
