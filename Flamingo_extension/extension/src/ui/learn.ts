// Learning Workspace (§4) — the full-tab design-time surface. The popup launches
// this with the form-tab context; here the operator names the form, picks a schema
// source, and watches the whole learning phase (capture → explore → bind → probe →
// dry-run) stream live, ending in a proposal queued for review. The run itself
// executes in the background worker against the FORM tab; this page only drives it
// over messages and renders state, so it survives being closed/reopened.

const BACKEND = 'http://localhost:4000';

interface DryStep {
  id: string;
  action: string;
  ok: boolean;
  value?: string;
  note?: string;
}
interface LearnOutcome {
  ok: boolean;
  mode: string;
  proposalId?: string;
  formName?: string;
  controls?: number;
  reveals?: number;
  edges?: number;
  rules?: number;
  coverage?: { pct: number; passed: boolean; mapped: number; columns: number; missed?: string[] };
  dryRun?: { held: number; total: number; source?: string; steps?: DryStep[] } | { skipped: string };
  irreversible?: Array<{ trigger: string; extra: string[] }>;
  depthCapped?: string[];
  // Field-level validation behavior discovered WITHOUT ever clicking Submit
  // (extension/src/learn/validate.ts) — required/format/length signals a
  // human should see before ratifying, same trust level as dry-run results.
  validation?: Array<{ accessibleName: string; probedValue: string; valid: boolean; validationMessage: string; ariaInvalid: boolean; describedByText: string }>;
  error?: string;
}
interface LearnStatus {
  phase: 'running' | 'done' | 'error';
  progress: string[];
  outcome?: LearnOutcome;
  error?: string;
}

function el<T extends HTMLElement>(id: string): T {
  const n = document.getElementById(id);
  if (!n) throw new Error(`missing #${id}`);
  return n as T;
}
const $ = {
  conn: el<HTMLSpanElement>('conn'),
  connText: el<HTMLSpanElement>('conn-text'),
  banner: el<HTMLDivElement>('banner'),
  target: el<HTMLDivElement>('target'),
  tBadge: el<HTMLDivElement>('t-badge'),
  tPortal: el<HTMLDivElement>('t-portal'),
  tUrl: el<HTMLDivElement>('t-url'),
  formId: el<HTMLInputElement>('form-id'),
  csv: el<HTMLSelectElement>('csv'),
  hint: el<HTMLTextAreaElement>('hint'),
  deep: el<HTMLInputElement>('deep'),
  go: el<HTMLButtonElement>('go'),
  stop: el<HTMLButtonElement>('stop'),
  ctaHint: el<HTMLSpanElement>('cta-hint'),
  progress: el<HTMLUListElement>('progress'),
  outcome: el<HTMLDivElement>('outcome'),
  outcomeHead: el<HTMLDivElement>('outcome-head'),
  outcomeBody: el<HTMLDivElement>('outcome-body'),
};

let lastMissed: string[] = []; // fields the last run couldn't reach — fed into re-learn
// The last run's per-field dry-run outcome — sent on re-learn so the AI sees what
// worked / failed (with the reason) and changes only the failures.
let lastResults: Array<{ id: string; ok: boolean; note?: string; value?: string }> = [];
// The formId lastMissed/lastResults actually belong to — cleared only by the
// explicit "Learn another form" button, so if the operator instead just
// retypes a DIFFERENT form id and presses Go again (without that button),
// runLearn() below would otherwise send the PREVIOUS form's missed-fields
// list into this form's explore-suggest prompt as if they were real targets
// on it (confirmed in a live trace: a Create Contact form's AI prompt was
// asked to find fields named after a completely unrelated earlier form).
let lastFormId: string | null = null;
// Remember the values the operator last ran per proposal, so re-opening the editor
// shows what WORKED instead of fresh (different) AI suggestions each time.
const lastValues = new Map<string, Record<string, string>>();

const params = new URLSearchParams(location.search);
const formTab = Number(params.get('formTab'));
const portalId = params.get('portal') ?? '';
const portalName = params.get('portalName') ?? portalId;

// --- background message bridge (same protocol the popup uses) ---------------

function send(message: unknown, timeoutMs = 8000): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: Record<string, unknown>): void => {
      if (done) return;
      done = true;
      window.clearTimeout(t);
      resolve(v);
    };
    const t = window.setTimeout(() => finish({ ok: false, error: 'Background did not respond — reload the extension.' }), timeoutMs);
    chrome.runtime.sendMessage(message, (reply: Record<string, unknown>) => {
      if (chrome.runtime.lastError) return finish({ ok: false, error: chrome.runtime.lastError.message ?? 'no response' });
      finish(reply ?? { ok: false, error: 'no response' });
    });
  });
}

function setConn(ok: boolean, text: string): void {
  $.conn.classList.toggle('off', !ok);
  $.connText.textContent = text;
}
function banner(msg: string): void {
  $.banner.textContent = msg;
  $.banner.classList.add('show');
}

// --- boot -------------------------------------------------------------------

async function boot(): Promise<void> {
  $.tBadge.textContent = (portalName[0] ?? '?').toUpperCase();
  $.tPortal.textContent = portalName;

  if (!formTab || !portalId) {
    $.target.classList.add('bad');
    $.tUrl.textContent = 'No form tab — open this from the popup while a portal form is open.';
    $.go.disabled = true;
    $.ctaHint.textContent = 'Open the extension popup on a logged-in portal form, then press “Teach a new form”.';
    return;
  }

  // Show which live tab/URL will be learned, and keep it the front tab of its
  // window so it stays rendered and un-throttled while we drive it (this workspace
  // is a separate window, so activating the form doesn't close it).
  try {
    const tab = await chrome.tabs.get(formTab);
    $.tUrl.textContent = tab.url ?? tab.title ?? `tab ${formTab}`;
    void chrome.tabs.update(formTab, { active: true }).catch(() => undefined);
  } catch {
    $.target.classList.add('bad');
    $.tUrl.textContent = `Form tab ${formTab} is gone — reopen the form and relaunch from the popup.`;
    $.go.disabled = true;
  }

  // Field-schema options (CSV-free default + any CSV adapters for this portal).
  const schemas = await send({ type: 'LIST_RECORD_SCHEMAS', portalId });
  const csvs = (schemas['ok'] && Array.isArray(schemas['csvs']) ? (schemas['csvs'] as string[]) : []);
  setConn(Boolean(schemas['ok']), schemas['ok'] ? 'connected' : 'backend off');
  if (!schemas['ok']) banner('Backend not reachable on :4000 — run  cd backend && npm start');
  $.csv.innerHTML =
    '<option value="">Self-learn from the form (no CSV)</option>' +
    csvs.map((c) => `<option value="${escapeAttr(c)}">Bind to columns of ${escapeHtml(c)}</option>`).join('');

  // Reattach to a run already in flight (or finished) for this form tab.
  const st = await send({ type: 'GET_LEARN_STATUS', tabId: formTab });
  const status = st['status'] as LearnStatus | null | undefined;
  if (status) {
    render(status);
    if (status.phase === 'running') {
      setBusy(true);
      void poll();
    }
  }
}

// --- run --------------------------------------------------------------------

$.go.addEventListener('click', () => void runLearn());

// Make it obvious the hint will be used: the button reflects the hint box live.
function syncGoLabel(): void {
  const hasHint = $.hint.value.trim().length > 0;
  $.go.textContent = hasHint ? 'Learn with hint' : 'Learn this form';
  $.go.classList.toggle('with-hint', hasHint);
}
$.hint.addEventListener('input', syncGoLabel);

// Show/hide the Stop button and lock the config while ANY operation (learn or dry-
// run) drives the live form, so it can always be aborted.
function setBusy(on: boolean): void {
  $.stop.style.display = on ? '' : 'none';
  $.go.disabled = on;
  if (!on) syncGoLabel();
}
// Stop aborts whatever is running on the form tab (learn or dry-run) — the
// background flips the cancel token and the run bails out after its current step.
$.stop.addEventListener('click', () => {
  $.stop.disabled = true;
  $.stop.textContent = 'Stopping…';
  void send({ type: 'STOP', tabId: formTab }).finally(() => {
    $.stop.disabled = false;
    $.stop.textContent = '■ Stop';
  });
});

async function runLearn(): Promise<void> {
  const formId = $.formId.value.trim().toLowerCase();
  if (!/^[a-z0-9-]+$/.test(formId)) {
    $.formId.focus();
    $.ctaHint.textContent = 'Form id must be lower-case letters, digits and hyphens (e.g. air-booking).';
    return;
  }
  setBusy(true);
  $.go.textContent = 'Learning…';
  $.outcome.classList.remove('show');
  $.progress.innerHTML = '<li>Starting…</li>';

  // Make sure the form tab is the rendered, front tab of its window before driving
  // it (the operator may have clicked away). Keeps popovers/animations live.
  await chrome.tabs.update(formTab, { active: true }).catch(() => undefined);

  const csv = $.csv.value || null;
  const hint = $.hint.value.trim() || undefined;
  const deepExplore = $.deep.checked;
  // Only carry lastMissed/lastResults forward when this is actually a
  // continuation of the SAME form (a re-learn) — a different formId means
  // the operator retyped it without clicking "Learn another form", and the
  // previous form's state must not leak into this one's AI prompts.
  if (formId !== lastFormId) {
    lastMissed = [];
    lastResults = [];
  }
  // Carry the previous run's missed fields (targets) AND its per-field outcome (what
  // worked / failed) so the AI's hint-driven changes focus on the actual failures.
  const reply = await send({ type: 'START_LEARN', tabId: formTab, portalId, formId, csv, hint, missed: lastMissed, deepExplore, priorResults: lastResults });
  lastFormId = formId;
  if (!reply['ok']) {
    // A learn or dry-run is already in flight for this tab (e.g. a stale click,
    // or a second panel open on the same form) — reattach to it via the normal
    // poll loop instead of reporting a spurious failure; setBusy(true) keeps
    // Stop visible so the operator can still abort whichever run is active.
    if (reply['alreadyRunning']) {
      void poll();
      return;
    }
    setBusy(false);
    $.progress.innerHTML = `<li>${escapeHtml(String(reply['error'] ?? 'could not start'))}</li>`;
    return;
  }
  void poll();
}

async function poll(): Promise<void> {
  for (;;) {
    const reply = await send({ type: 'GET_LEARN_STATUS', tabId: formTab });
    const status = reply['status'] as LearnStatus | null | undefined;
    if (!status) break;
    render(status);
    if (status.phase !== 'running') break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  setBusy(false);
}

// --- render -----------------------------------------------------------------

function render(status: LearnStatus): void {
  const lines = status.progress.length ? status.progress : ['Working…'];
  const running = status.phase === 'running';
  $.progress.innerHTML = lines
    .map((line, i) => `<li class="${!running && i === lines.length - 1 ? 'done' : ''}">${escapeHtml(line)}</li>`)
    .join('');
  $.progress.scrollTop = $.progress.scrollHeight;

  if (running) {
    $.outcome.classList.remove('show');
    return;
  }

  const o = status.outcome;
  const good = status.phase === 'done' && o?.ok;
  $.outcome.className = 'outcome show ' + (good ? 'ok' : 'bad');

  if (!good || !o) {
    const msg = status.error ?? o?.error ?? 'Unknown error';
    const wasStopped = /stopped by operator/i.test(msg);
    $.outcomeHead.textContent = wasStopped ? '■ Stopped by operator' : 'Learning failed';
    $.outcomeBody.innerHTML =
      `<p>${escapeHtml(msg)}</p>` +
      `<p class="reopen">Nothing was submitted. Reopen the form fresh before trying again.</p>`;
    return;
  }

  const cov = o.coverage;
  const covPct = cov ? `${Math.round(cov.pct * 100)}%` : '—';
  const gateWarn = cov ? !cov.passed : false;
  const dry =
    o.dryRun && 'held' in o.dryRun
      ? `${o.dryRun.held}/${o.dryRun.total}`
      : 'skipped';
  const drySrc = o.dryRun && 'held' in o.dryRun && o.dryRun.source ? o.dryRun.source : '';

  const missed = o.coverage?.missed ?? [];
  // Extract just the field names (before the " — reason") so re-learn can target them.
  lastMissed = missed.map((m) => m.split(' — ')[0]!.trim()).filter(Boolean);
  // Remember per-field outcomes for the next re-learn (id, ok, value/note).
  lastResults = o.dryRun && 'held' in o.dryRun && o.dryRun.steps ? o.dryRun.steps.map((s) => ({ id: s.id, ok: s.ok, ...(s.note ? { note: s.note } : {}), ...(s.value ? { value: s.value } : {}) })) : [];
  const missedBlock = missed.length
    ? `<details class="section" style="margin-top:12px" open><summary>What it missed <span class="count">${missed.length}</span></summary><div class="body"><ul style="margin:0;padding-left:18px;font-size:12.5px;color:var(--muted)">${missed
        .slice(0, 40)
        .map((m) => `<li>${escapeHtml(m)}</li>`)
        .join('')}</ul></div></details>`
    : '';

  const dryFields = o.dryRun && 'held' in o.dryRun && o.dryRun.steps?.length
    ? `<details class="section" style="margin-top:12px"><summary>Dry-run fields <span class="count">${o.dryRun.held}/${o.dryRun.total} held</span></summary><div class="body" style="overflow-x:auto"><table><thead><tr><th></th><th>field</th><th>action</th><th>value / note</th></tr></thead><tbody>${o.dryRun.steps
        .map((s) => `<tr><td>${s.ok ? '✓' : '✗'}</td><td class="mono">${escapeHtml(s.id)}</td><td>${escapeHtml(s.action)}</td><td class="mono">${escapeHtml(s.ok ? (s.value ?? '') : (s.note ?? 'failed'))}</td></tr>`)
        .join('')}</tbody></table></div></details>`
    : '';

  // A probe whose revert did not fully undo what it added (e.g. a "Load
  // More"-shaped button) leaves the form mutated — non-fatal, but the
  // operator should see it before trusting the captured field set.
  const irreversible = o.irreversible ?? [];
  const irreversibleBlock = irreversible.length
    ? `<details class="section" style="margin-top:12px" open><summary>⚠ Probes that didn't fully revert <span class="count">${irreversible.length}</span></summary><div class="body"><ul style="margin:0;padding-left:18px;font-size:12.5px;color:var(--muted)">${irreversible
        .map((ir) => `<li><b>${escapeHtml(ir.trigger)}</b> — ${ir.extra.length} extra control(s) left behind: ${escapeHtml(ir.extra.slice(0, 5).join(', '))}${ir.extra.length > 5 ? ', …' : ''}</li>`)
        .join('')}</ul></div></details>`
    : '';

  // A trigger whose reveal landed exactly at the exploration depth ceiling —
  // there may be more fields gated behind it this run never reached.
  const depthCapped = o.depthCapped ?? [];
  const depthCappedBlock = depthCapped.length
    ? `<details class="section" style="margin-top:12px"><summary>⚠ Depth-capped reveals <span class="count">${depthCapped.length}</span></summary><div class="body"><p class="hint" style="margin:0 0 8px">These triggers revealed fields at the exploration depth limit — there may be more behind them. Increase the exploration budget/depth and re-learn to check.</p><ul style="margin:0;padding-left:18px;font-size:12.5px;color:var(--muted)">${depthCapped
        .map((trigger) => `<li>${escapeHtml(trigger)}</li>`)
        .join('')}</ul></div></details>`
    : '';

  // Validation signals found by filling one boundary/invalid value per field
  // and reading it back — never a submit. Only the fields that actually
  // showed a signal (required/format/length/custom message) are worth a
  // human's attention; a clean field is silently omitted, same posture as
  // the missed/irreversible blocks above.
  const flaggedValidation = (o.validation ?? []).filter((v) => !v.valid || v.ariaInvalid || v.validationMessage || v.describedByText);
  const validationBlock = flaggedValidation.length
    ? `<details class="section" style="margin-top:12px"><summary>Validation signals (never submitted) <span class="count">${flaggedValidation.length}</span></summary><div class="body" style="overflow-x:auto"><table><thead><tr><th>field</th><th>probed with</th><th>message</th></tr></thead><tbody>${flaggedValidation
        .map((v) => `<tr><td class="mono">${escapeHtml(v.accessibleName)}</td><td class="mono">${escapeHtml(v.probedValue || '(empty)')}</td><td>${escapeHtml(v.validationMessage || v.describedByText || (v.ariaInvalid ? 'flagged invalid' : ''))}</td></tr>`)
        .join('')}</tbody></table></div></details>`
    : '';

  $.outcomeHead.textContent = '✓ Proposal queued for review';
  $.outcomeBody.innerHTML = `
    <div class="stats">
      <div class="stat"><div class="k">Controls</div><div class="v">${o.controls ?? 0}</div></div>
      <div class="stat"><div class="k">Reveals</div><div class="v">${o.reveals ?? 0}</div></div>
      <div class="stat"><div class="k">Edges</div><div class="v">${o.edges ?? 0}</div></div>
      <div class="stat"><div class="k">Rules</div><div class="v">${o.rules ?? 0}</div></div>
      <div class="stat ${gateWarn ? 'warn' : 'good'}"><div class="k">Coverage</div><div class="v">${covPct}${cov ? ` <small>${cov.mapped}/${cov.columns}</small>` : ''}</div></div>
      <div class="stat"><div class="k">Dry-run</div><div class="v">${dry}${drySrc ? ` <small>${escapeHtml(drySrc)}</small>` : ''}</div></div>
    </div>
    <p style="margin:14px 0 0;font-size:13px">
      <b>${escapeHtml(o.formName ?? '')}</b> · ${o.mode === 'self-schema' ? 'self-learned (no CSV)' : 'bound to CSV'}
      · proposal <code>${escapeHtml(o.proposalId ?? '')}</code>
    </p>
    ${gateWarn ? '<div class="warnrow">Coverage gate needs review — some fields could not be uniquely located or mapped. Give a hint below and re-learn, or review before ratifying.</div>' : ''}
    ${missedBlock}
    ${irreversibleBlock}
    ${depthCappedBlock}
    ${validationBlock}
    ${dryFields}
    <div style="margin-top:14px">
      <label class="k" for="refine-hint">Tell the AI what to fix, then re-learn (rectify here)</label>
      <textarea class="text" id="refine-hint" placeholder="e.g. Set Category=Hazardous to reveal UN Number / IMO Class · map 'Receiver' to Consignee · the POD field is a searchable port"></textarea>
    </div>
    <p class="reopen">Re-learning drives the live form again — reopen it fresh first.</p>
    <div class="actions">
      <button class="primary" id="relearn" style="padding:10px 16px">↻ Re-learn with this hint</button>
      <button class="ghost" id="dry-again">▷ Dry-run — edit values</button>
      <button class="primary" id="ratify" style="padding:10px 16px;background:var(--green)">Ratify → make it live</button>
      <button class="ghost" id="open-review">Open review dashboard →</button>
      <button class="ghost" id="learn-another">Learn another form</button>
    </div>
    <div id="dry-again-note" style="margin-top:10px"></div>
    <div id="ratify-note" style="margin-top:10px"></div>`;

  el<HTMLButtonElement>('dry-again').addEventListener('click', () => void openValueEditor(o.proposalId));

  // Rectify-in-place: the refine hint feeds the AI on the next run.
  const refine = document.getElementById('refine-hint') as HTMLTextAreaElement | null;
  if (refine) refine.value = $.hint.value;
  el<HTMLButtonElement>('relearn').addEventListener('click', () => {
    if (refine) $.hint.value = refine.value.trim();
    void runLearn();
  });

  const ratifyBtn = el<HTMLButtonElement>('ratify');
  ratifyBtn.addEventListener('click', () => void ratify(o.proposalId, ratifyBtn));
  el<HTMLButtonElement>('open-review').addEventListener('click', () => void openReviewPanel());
  el<HTMLButtonElement>('learn-another').addEventListener('click', () => {
    $.formId.value = '';
    lastMissed = [];
    lastResults = [];
    lastFormId = null;
    $.outcome.classList.remove('show');
    $.progress.innerHTML = '<li>Idle — configure and press “Learn this form”.</li>';
    $.formId.focus();
  });
}

// Ratify the just-learned proposal into a live recipe — the whole flow stays in the
// panel. successCheck/healingPolicy get safe defaults here; tune them later in the
// review dashboard from a real confirmation page.
async function ratify(proposalId: string | undefined, btn: HTMLButtonElement): Promise<void> {
  const note = document.getElementById('ratify-note');
  if (!proposalId) return;
  btn.disabled = true;
  btn.textContent = 'Ratifying…';
  try {
    const r = await fetch(`${BACKEND}/proposals/${encodeURIComponent(proposalId)}/ratify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `${r.status}`);
    const body = (await r.json()) as { version: number };
    if (note) note.innerHTML = `<div class="ratified-note">✓ Ratified as v${body.version} — live. It now appears in the operator's Form picker.</div>`;
    btn.textContent = 'Ratified ✓';
  } catch (error) {
    btn.disabled = false;
    btn.textContent = 'Ratify → make it live';
    if (note) note.innerHTML = `<div class="warnrow">Ratify failed: ${escapeHtml(error instanceof Error ? error.message : String(error))}</div>`;
  }
}

// Open the EDITABLE value editor: one input per field, pre-filled with a suggested
// value, plus a button to dry-run the live form with exactly those values. This is
// the operator's control over what gets typed — the fix for async dropdowns that
// need a real search term (type "sudeeksha" → the field searches → picks).
interface FieldRow { field: string; name: string; widgetClass: string; value: string }
async function openValueEditor(proposalId: string | undefined): Promise<void> {
  const note = document.getElementById('dry-again-note');
  if (!proposalId || !note) return;
  note.innerHTML = '<div class="hint">Loading fields…</div>';
  const reply = (await send({ type: 'PROPOSAL_FIELDS', proposalId }, 30000)) as { ok: boolean; fields?: FieldRow[]; error?: string };
  if (!reply.ok || !reply.fields) {
    note.innerHTML = `<div class="warnrow">Could not load fields: ${escapeHtml(reply.error ?? 'unknown')}</div>`;
    return;
  }
  // Prefer the values the operator last ran (what worked) over fresh AI suggestions.
  const remembered = lastValues.get(proposalId);
  const reused = Boolean(remembered);
  // Stacked layout — label above, full-width input below. A 2-column table squeezed
  // the input to nothing in the narrow side panel when labels are long; stacking
  // keeps every input full-width and editable regardless of panel width.
  const inputs = reply.fields
    .map((f, i) => {
      const v = remembered?.[f.field] ?? f.value;
      return (
        `<div class="dv-row">` +
        `<label class="dv-label" for="dv-${i}">${escapeHtml(f.name)} <span class="dv-widget">${escapeHtml(f.widgetClass)}</span></label>` +
        `<input class="text dv" data-field="${escapeAttr(f.field)}" id="dv-${i}" value="${escapeAttr(v)}" placeholder="value to type / search" autocomplete="off" spellcheck="false" />` +
        `</div>`
      );
    })
    .join('');
  note.innerHTML = `
    <details class="section" open>
      <summary>Dry-run values <span class="count">${reply.fields.length} fields — edit, then run</span></summary>
      <div class="body">
        <p class="hint" style="margin:0 0 10px">${reused ? 'Showing the values you last ran. ' : ''}Edit any value. For searchable dropdowns, type a real term the form can find (e.g. a name). The dry-run fills the live form with exactly these — nothing is submitted.</p>
        ${inputs}
        <div class="actions" style="margin-top:12px">
          <button class="primary" id="dv-run" style="padding:10px 16px">▷ Dry-run with these values</button>
        </div>
        <div id="dv-result" style="margin-top:10px"></div>
      </div>
    </details>`;
  el<HTMLButtonElement>('dv-run').addEventListener('click', (e) => void runEditedDryRun(proposalId, e.currentTarget as HTMLButtonElement));
}

async function runEditedDryRun(proposalId: string, btn: HTMLButtonElement): Promise<void> {
  const result = document.getElementById('dv-result');
  const values: Record<string, string> = {};
  for (const inp of Array.from(document.querySelectorAll<HTMLInputElement>('input.dv'))) {
    const f = inp.dataset['field'];
    if (f) values[f] = inp.value;
  }
  lastValues.set(proposalId, values); // remember what we ran, so a reopen shows it
  btn.disabled = true;
  btn.textContent = 'Dry-running…';
  $.stop.style.display = ''; // allow aborting the dry-run too
  await chrome.tabs.update(formTab, { active: true }).catch(() => undefined); // bring the form forward to watch
  const reply = (await send({ type: 'DRY_RUN', tabId: formTab, proposalId, values }, 60000)) as {
    ok: boolean;
    alreadyRunning?: boolean;
    result?: { held: number; total: number; steps?: DryStep[] };
    error?: string;
  };
  btn.disabled = false;
  btn.textContent = '▷ Dry-run with these values';
  $.stop.style.display = 'none';
  if (!reply.ok || !reply.result) {
    // Unlike a learn run, a dry-run has no poll-based status to reattach to —
    // it's a direct request/response — so a concurrent run on this tab can only
    // be reported, not reattached; the operator waits for it (or Stops it) then retries.
    const msg = reply.alreadyRunning
      ? 'A learn or dry-run is already running on this tab — wait for it to finish (or press Stop) and try again.'
      : `Dry-run failed: ${escapeHtml(reply.error ?? 'unknown')}`;
    if (result) result.innerHTML = `<div class="warnrow">${msg}</div>`;
    return;
  }
  const r = reply.result;
  const rows = (r.steps ?? [])
    .map((s) => `<tr><td>${s.ok ? '✓' : '✗'}</td><td class="mono">${escapeHtml(s.id)}</td><td>${escapeHtml(s.action)}</td><td class="mono">${escapeHtml(s.ok ? (s.value ?? '') : (s.note ?? 'failed'))}</td></tr>`)
    .join('');
  if (result) {
    result.innerHTML = `<details class="section" open><summary>Result <span class="count">${r.held}/${r.total} held</span></summary><div class="body" style="overflow-x:auto"><table><thead><tr><th></th><th>field</th><th>action</th><th>value / note</th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
  }
}

// Open the review dashboard in the side panel too (stay inside the extension).
async function openReviewPanel(): Promise<void> {
  try {
    const win = await chrome.windows.getCurrent();
    await chrome.sidePanel.setOptions({ path: 'review.html', enabled: true });
    await chrome.sidePanel.open(win.id !== undefined ? { windowId: win.id } : { tabId: formTab });
  } catch {
    await chrome.tabs.create({ url: chrome.runtime.getURL('review.html') });
  }
}

// --- utils ------------------------------------------------------------------

function escapeHtml(v: string): string {
  return v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
function escapeAttr(v: string): string {
  return escapeHtml(v);
}

void boot();
