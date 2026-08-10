// Proposal Review dashboard (§4.1 step 5, §6.3) — the human ratification gate as a
// real UI. A reviewer sees each learned proposal (steps, coverage, dependency rules,
// dry-run), then ratifies it into a live versioned recipe or rejects it. This is an
// extension page (not a content script), so it fetches the backend directly over the
// host permission — no page/DOM access, only our own API.

const BACKEND = 'http://localhost:4000';

// --- types (a display view of the backend proposal) ------------------------

type Status = 'proposed' | 'ratified' | 'rejected';

interface Summary {
  id: string;
  portalId: string;
  formId: string;
  formName: string;
  status: Status;
  createdAt: string;
  steps: number;
  ratifiedVersion?: number;
}

interface Step {
  id: string;
  action: string;
  bindsTo?: string;
  required?: boolean;
  locator: { primary: string; fallbacks?: string[] };
}
interface Draft {
  entryUrl: string;
  readySelector: string;
  steps: Step[];
  submit: { locator: { primary: string } };
}
// Mirrors shared/coverage.ts's UnreachableCode — kept as a plain string union
// here (not imported) since this UI page bundles independently of the
// backend/shared TS project boundary; an entry with no `detail` at all (an
// LLM-declined binding whose free-text reason isn't classified) falls into
// the 'other' bucket below, exactly as it silently did before this existed.
type UnreachableCode =
  | 'depth-exceeded'
  | 'unsupported-widget'
  | 'duplicate-instance'
  | 'degenerate-locator'
  | 'duplicate-locator'
  | 'no-control-found'
  | 'ai-binding-declined'
  | 'row-index-ambiguous';
interface UnreachableDetail {
  code: UnreachableCode;
}
interface Coverage {
  coveragePct?: number;
  mappedColumns?: number;
  csvColumns?: number;
  passed?: boolean;
  pending?: Array<{ column: string; reason: string; detail?: UnreachableDetail }>;
  unmatched?: Array<{ column: string; reason: string; detail?: UnreachableDetail }>;
  locatorIssues?: Array<{ column: string; reason: string; primary: string; detail?: UnreachableDetail }>;
}
interface Rule {
  type: string;
  predicate: { control: string; op: string; value?: unknown };
  effect: { kind: string; target: string; source?: string };
  confidence?: number;
  support?: number;
}
interface Proposal extends Summary {
  draft: Draft;
  model?: { meta?: { heading?: string; submitName?: string; url?: string }; controls?: unknown[] };
  coverage?: Coverage;
  rules?: { rules?: Rule[] };
  dryRun?: { held: number; total: number; source?: string } | { skipped: string };
  // Field-level validation behavior discovered WITHOUT ever clicking Submit
  // (extension/src/learn/validate.ts) — required/format/length signals a
  // reviewer should see before ratifying, same trust level as dry-run.
  validation?: Array<{ accessibleName: string; probedValue: string; valid: boolean; validationMessage: string; ariaInvalid: boolean; describedByText: string }>;
}

// --- element helpers -------------------------------------------------------

function el<T extends HTMLElement>(id: string): T {
  const n = document.getElementById(id);
  if (!n) throw new Error(`missing #${id}`);
  return n as T;
}
const $list = el<HTMLUListElement>('list');
const $detail = el<HTMLElement>('detail');
const $conn = el<HTMLSpanElement>('conn');
const $connText = el<HTMLSpanElement>('conn-text');
const $banner = el<HTMLDivElement>('banner');
const $toast = el<HTMLDivElement>('toast');
const $nProposed = el<HTMLSpanElement>('n-proposed');

let currentStatus: Status | 'all' = 'proposed';
let summaries: Summary[] = [];
let selectedId: string | null = null;

// --- backend ---------------------------------------------------------------

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`${BACKEND}${path}`, init);
  if (!r.ok) {
    let msg = `${r.status}`;
    try {
      const body = (await r.json()) as { error?: string };
      if (body.error) msg = body.error;
    } catch {
      /* non-JSON error */
    }
    throw new Error(msg);
  }
  return (await r.json()) as T;
}

function setConn(ok: boolean, text: string): void {
  $conn.classList.toggle('off', !ok);
  $connText.textContent = text;
}
function showBanner(msg: string): void {
  $banner.textContent = msg;
  $banner.classList.add('show');
}
function hideBanner(): void {
  $banner.classList.remove('show');
}

let toastTimer: number | undefined;
function toast(msg: string, bad = false): void {
  $toast.textContent = msg;
  $toast.className = 'toast show' + (bad ? ' bad' : '');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => ($toast.className = 'toast'), 3200);
}

// --- list ------------------------------------------------------------------

async function loadList(): Promise<void> {
  hideBanner();
  try {
    const q = currentStatus === 'all' ? '' : `?status=${currentStatus}`;
    const data = await api<{ proposals: Summary[] }>(`/proposals${q}`);
    summaries = data.proposals;
    setConn(true, 'connected');
    // Keep the Proposed count fresh regardless of the active filter.
    if (currentStatus === 'proposed') {
      $nProposed.textContent = summaries.length ? String(summaries.length) : '';
    } else {
      try {
        const p = await api<{ proposals: Summary[] }>(`/proposals?status=proposed`);
        $nProposed.textContent = p.proposals.length ? String(p.proposals.length) : '';
      } catch {
        /* ignore */
      }
    }
    renderList();
  } catch (error) {
    setConn(false, 'backend off');
    showBanner(`Backend not reachable on :4000 — run  cd backend && npm start   (${error instanceof Error ? error.message : String(error)})`);
    $list.innerHTML = '';
  }
}

function renderList(): void {
  if (summaries.length === 0) {
    $list.innerHTML = `<li style="padding:20px;color:var(--muted);text-align:center;font-size:13px">No ${currentStatus === 'all' ? '' : currentStatus + ' '}proposals.</li>`;
    return;
  }
  $list.innerHTML = summaries
    .map(
      (s) => `
      <li class="p-card${s.id === selectedId ? ' selected' : ''}" data-id="${escapeAttr(s.id)}" tabindex="0" role="button">
        <div class="row1">
          <span class="fname">${escapeHtml(s.formName)}</span>
          <span class="badge ${s.status}">${s.status}${s.ratifiedVersion ? ` v${s.ratifiedVersion}` : ''}</span>
        </div>
        <div class="sub">${escapeHtml(s.portalId)} · ${escapeHtml(s.formId)}</div>
        <div class="meta"><span>${s.steps} steps</span><span>${fmtDate(s.createdAt)}</span></div>
      </li>`,
    )
    .join('');
  for (const li of Array.from($list.querySelectorAll<HTMLLIElement>('.p-card'))) {
    const id = li.dataset['id']!;
    li.addEventListener('click', () => void selectProposal(id));
    li.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        void selectProposal(id);
      }
    });
  }
}

// --- detail ----------------------------------------------------------------

async function selectProposal(id: string): Promise<void> {
  selectedId = id;
  renderList();
  $detail.innerHTML = '<div class="empty"><p>Loading…</p></div>';
  try {
    const p = await api<Proposal>(`/proposals/${encodeURIComponent(id)}`);
    renderDetail(p);
  } catch (error) {
    $detail.innerHTML = `<div class="empty"><p>Could not load proposal.<br/>${escapeHtml(error instanceof Error ? error.message : String(error))}</p></div>`;
  }
}

function renderDetail(p: Proposal): void {
  const cov = p.coverage ?? {};
  const covPct = cov.coveragePct !== undefined ? `${Math.round(cov.coveragePct * 100)}%` : '—';
  const controls = p.model?.controls?.length ?? '—';
  const ruleCount = p.rules?.rules?.length ?? 0;
  const dry = p.dryRun && 'held' in p.dryRun ? `${p.dryRun.held}/${p.dryRun.total}` : 'skipped';
  const drySource = p.dryRun && 'held' in p.dryRun && p.dryRun.source ? p.dryRun.source : '';

  const stepsRows = p.draft.steps
    .map(
      (s) => `
      <tr>
        <td class="mono">${escapeHtml(s.id)}</td>
        <td><span class="tag">${escapeHtml(s.action)}</span></td>
        <td>${s.bindsTo ? `<span class="mono">${escapeHtml(s.bindsTo)}</span>` : '<span class="tag opt">—</span>'}</td>
        <td><span class="tag ${s.required === false ? 'opt' : 'req'}">${s.required === false ? 'optional' : 'required'}</span></td>
        <td class="mono">${escapeHtml(s.locator.primary)}</td>
      </tr>`,
    )
    .join('');

  const rulesHtml = ruleCount
    ? (p.rules!.rules ?? [])
        .slice(0, 60)
        .map((r) => {
          const val = Array.isArray(r.predicate.value)
            ? `∈{${(r.predicate.value as unknown[]).map(String).join(', ')}}`
            : r.predicate.value !== undefined
              ? `= "${String(r.predicate.value)}"`
              : `(${r.predicate.op})`;
          const conf = r.confidence !== undefined ? `${Math.round(r.confidence * 100)}%` : '';
          return `<div class="rule"><span class="conf">${conf}</span><b>IF</b> ${escapeHtml(short(r.predicate.control))} ${escapeHtml(val)} <b>THEN</b> ${escapeHtml(r.effect.kind)}(${escapeHtml(short(r.effect.target))})</div>`;
        })
        .join('')
    : '<p style="color:var(--muted);font-size:12.5px;margin:0">No dependency rules inferred.</p>';

  // One entry per coverage issue, carrying which of the three source lists it
  // came from (for the raw text) and its structured code (for grouping) —
  // a depth-exceeded field, an unsupported widget, and a duplicate locator
  // used to all look identical in one flat bullet list.
  interface CovIssue {
    text: string;
    code: UnreachableCode | 'other';
  }
  const covIssueList: CovIssue[] = [
    ...(cov.pending ?? []).map((x): CovIssue => ({ text: `pending: ${x.column} — ${x.reason}`, code: x.detail?.code ?? 'other' })),
    ...(cov.unmatched ?? []).map((x): CovIssue => ({ text: `unmatched: ${x.column} — ${x.reason}`, code: x.detail?.code ?? 'other' })),
    ...(cov.locatorIssues ?? []).map((x): CovIssue => ({ text: `locator: ${x.column} — ${x.reason} (${x.primary})`, code: x.detail?.code ?? 'other' })),
  ];
  const covHtml = covIssueList.length ? renderGroupedCoverageIssues(covIssueList) : '<p style="color:var(--green);font-size:12.5px;margin:0">Every field is cleanly mapped.</p>';

  // Only fields that actually showed a validation signal (required/format/
  // length/custom message) are worth a reviewer's attention — a clean field
  // is silently omitted, same posture as the coverage-issue list above.
  const flaggedValidation = (p.validation ?? []).filter((v) => !v.valid || v.ariaInvalid || v.validationMessage || v.describedByText);
  const validationHtml = flaggedValidation.length
    ? `<table><thead><tr><th>field</th><th>probed with</th><th>message</th></tr></thead><tbody>${flaggedValidation
        .map((v) => `<tr><td class="mono">${escapeHtml(v.accessibleName)}</td><td class="mono">${escapeHtml(v.probedValue || '(empty)')}</td><td>${escapeHtml(v.validationMessage || v.describedByText || (v.ariaInvalid ? 'flagged invalid' : ''))}</td></tr>`)
        .join('')}</tbody></table>`
    : '<p style="color:var(--muted);font-size:12.5px;margin:0">No validation signals probed, or every probed field held clean.</p>';

  const gateWarn = cov.passed === false;

  const actions =
    p.status === 'ratified'
      ? `<div class="ratified-note">✓ Ratified as v${p.ratifiedVersion ?? '?'} — live at recipes/${escapeHtml(p.formId)}.json</div>`
      : p.status === 'rejected'
        ? `<div class="ratified-note" style="background:var(--red-bg);border-color:var(--red-line);color:var(--red)">✕ Rejected — kept for audit, not committed.</div>`
        : renderActions(p);

  $detail.innerHTML = `
    <div class="d-head">
      <div class="d-title">
        <h2>${escapeHtml(p.formName)}</h2>
        <div class="path">${escapeHtml(p.portalId)} / ${escapeHtml(p.formId)} · ${escapeHtml(p.id)}</div>
      </div>
      <span class="badge ${p.status}">${p.status}${p.ratifiedVersion ? ` v${p.ratifiedVersion}` : ''}</span>
    </div>

    <div class="stats">
      <div class="stat"><div class="k">Controls</div><div class="v">${controls}</div></div>
      <div class="stat"><div class="k">Steps</div><div class="v">${p.draft.steps.length}</div></div>
      <div class="stat ${gateWarn ? 'warn' : 'good'}"><div class="k">Coverage</div><div class="v">${covPct}${cov.mappedColumns !== undefined ? ` <small>${cov.mappedColumns}/${cov.csvColumns}</small>` : ''}</div></div>
      <div class="stat"><div class="k">Rules</div><div class="v">${ruleCount}</div></div>
      <div class="stat"><div class="k">Dry-run</div><div class="v">${dry}${drySource ? ` <small>${escapeHtml(drySource)}</small>` : ''}</div></div>
    </div>

    <details class="section" open>
      <summary>Steps <span class="count">${p.draft.steps.length}</span></summary>
      <div class="body" style="overflow-x:auto">
        <table>
          <thead><tr><th>id</th><th>action</th><th>binds to</th><th>need</th><th>locator</th></tr></thead>
          <tbody>${stepsRows}</tbody>
        </table>
        <p style="font-size:12px;color:var(--muted);margin:12px 0 0">
          Submit: <span class="mono">${escapeHtml(p.draft.submit.locator.primary)}</span> · ready: <span class="mono">${escapeHtml(p.draft.readySelector)}</span>
        </p>
      </div>
    </details>

    <details class="section">
      <summary>Dependency rules <span class="count">${ruleCount}</span></summary>
      <div class="body">${rulesHtml}</div>
    </details>

    <details class="section">
      <summary>Coverage detail <span class="count">${covIssueList.length || 'clean'}</span></summary>
      <div class="body">${covHtml}</div>
    </details>

    <details class="section">
      <summary>Validation signals (never submitted) <span class="count">${flaggedValidation.length}</span></summary>
      <div class="body" style="overflow-x:auto">${validationHtml}</div>
    </details>

    <details class="section">
      <summary>Raw proposal (JSON)</summary>
      <div class="body"><pre class="raw">${escapeHtml(JSON.stringify(p, null, 2))}</pre></div>
    </details>

    ${actions}
  `;

  wireActions(p);
}

// A short label + a remediation hint per code — what a reviewer actually
// needs to know to act on a group, not just its raw reason string.
const CODE_META: Record<UnreachableCode | 'other', { label: string; hint: string }> = {
  'depth-exceeded': { label: 'Needs deeper exploration', hint: 'Increase the exploration budget/depth and re-learn.' },
  'unsupported-widget': { label: 'Unsupported widget', hint: 'Give a hint describing how to drive this control, or define a manual strategy.' },
  'duplicate-instance': { label: 'Duplicate/ambiguous instance', hint: 'Two controls resolve to the same element — needs a more specific locator.' },
  'degenerate-locator': { label: 'Weak locator', hint: 'No stable name — needs a better selector.' },
  'duplicate-locator': { label: 'Duplicate locator', hint: 'Shared by another step — needs a more specific locator.' },
  'no-control-found': { label: 'No matching control', hint: 'This record column has no corresponding field on the form.' },
  'ai-binding-declined': { label: 'Binding uncertain', hint: 'The AI could not confidently map this column.' },
  'row-index-ambiguous': { label: 'Ambiguous repeated row', hint: "Inside a repeated group; its row couldn't be uniquely identified." },
  other: { label: 'Other', hint: '' },
};

// Grouped, badged sections keyed by code — replaces one flat bullet list so a
// depth-exceeded field, an unsupported widget, and a duplicate locator (which
// need entirely different remediation) are visually distinct at a glance.
function renderGroupedCoverageIssues(issues: Array<{ text: string; code: UnreachableCode | 'other' }>): string {
  const groups = new Map<UnreachableCode | 'other', string[]>();
  for (const issue of issues) {
    const arr = groups.get(issue.code);
    if (arr) arr.push(issue.text);
    else groups.set(issue.code, [issue.text]);
  }
  return [...groups.entries()]
    .map(([code, texts]) => {
      const meta = CODE_META[code];
      return `
        <div class="cov-group" style="margin-bottom:10px">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">
            <span class="tag">${escapeHtml(meta.label)}</span>
            <span style="font-size:11.5px;color:var(--muted)">${texts.length}</span>
          </div>
          ${meta.hint ? `<p style="margin:0 0 6px;font-size:11.5px;color:var(--muted)">${escapeHtml(meta.hint)}</p>` : ''}
          <ul class="plain">${texts.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ul>
        </div>`;
    })
    .join('');
}

function renderActions(p: Proposal): string {
  const defaultSuccess = JSON.stringify({ confirmationRegex: '.+', readFrom: 'css:body', mustContainText: [], errorMarkers: [] }, null, 2);
  return `
    <div class="actions">
      <div class="row">
        <button class="primary" id="ratify">Ratify → commit live recipe</button>
        <button class="danger" id="reject">Reject</button>
      </div>
      <button class="adv-toggle" id="adv-toggle">Advanced: tune success check / healing / entry URL ▾</button>
      <div class="adv" id="adv">
        <label>Entry URL (optional)</label>
        <input id="adv-entry" type="text" value="${escapeAttr(p.draft.entryUrl || p.model?.meta?.url || '')}" placeholder="https://portal.example/form" />
        <label>successCheck (JSON — leave blank for the safe placeholder)</label>
        <textarea id="adv-success" placeholder='${escapeAttr(defaultSuccess)}'></textarea>
        <p class="hint">Tune this from a real confirmation page. Blank = permissive placeholder until then.</p>
        <label>healingPolicy (JSON — leave blank for the default)</label>
        <textarea id="adv-heal" placeholder='{"autoHealActions":["fill"],"neverAutoHeal":["submit"],"minConfidence":0.8,"retryBudget":2}'></textarea>
      </div>
    </div>`;
}

function wireActions(p: Proposal): void {
  if (p.status !== 'proposed') return;
  const advToggle = document.getElementById('adv-toggle');
  const adv = document.getElementById('adv');
  advToggle?.addEventListener('click', () => adv?.classList.toggle('show'));

  el<HTMLButtonElement>('ratify').addEventListener('click', () => void ratify(p));
  el<HTMLButtonElement>('reject').addEventListener('click', () => void reject(p));
}

type JsonParse = { ok: true; value: unknown | undefined } | { ok: false; error: string };

function parseOptionalJson(id: string, label: string): JsonParse {
  const node = document.getElementById(id) as HTMLTextAreaElement | null;
  const text = (node?.value ?? '').trim();
  if (!text) return { ok: true, value: undefined };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, error: `${label} is not valid JSON` };
  }
}

async function ratify(p: Proposal): Promise<void> {
  const btn = el<HTMLButtonElement>('ratify');
  const successCheck = parseOptionalJson('adv-success', 'successCheck');
  const healingPolicy = parseOptionalJson('adv-heal', 'healingPolicy');
  for (const r of [successCheck, healingPolicy]) {
    if (!r.ok) {
      toast(r.error, true);
      return;
    }
  }
  const entry = (document.getElementById('adv-entry') as HTMLInputElement | null)?.value.trim();

  const body: Record<string, unknown> = {};
  if (successCheck.ok && successCheck.value !== undefined) body['successCheck'] = successCheck.value;
  if (healingPolicy.ok && healingPolicy.value !== undefined) body['healingPolicy'] = healingPolicy.value;
  if (entry) body['entryUrl'] = entry;

  btn.disabled = true;
  btn.textContent = 'Ratifying…';
  try {
    const res = await api<{ version: number }>(`/proposals/${encodeURIComponent(p.id)}/ratify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    toast(`Ratified ${p.formName} → v${res.version}`);
    await loadList();
    await selectProposal(p.id); // re-render as ratified
  } catch (error) {
    btn.disabled = false;
    btn.textContent = 'Ratify → commit live recipe';
    toast(`Ratify failed: ${error instanceof Error ? error.message : String(error)}`, true);
  }
}

async function reject(p: Proposal): Promise<void> {
  const reason = window.prompt(`Reject "${p.formName}"? Optional reason:`, '');
  if (reason === null) return; // cancelled
  try {
    await api(`/proposals/${encodeURIComponent(p.id)}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    });
    toast(`Rejected ${p.formName}`);
    await loadList();
    await selectProposal(p.id);
  } catch (error) {
    toast(`Reject failed: ${error instanceof Error ? error.message : String(error)}`, true);
  }
}

// --- filters + boot --------------------------------------------------------

for (const chip of Array.from(document.querySelectorAll<HTMLButtonElement>('.chip'))) {
  chip.addEventListener('click', () => {
    for (const c of Array.from(document.querySelectorAll('.chip'))) c.classList.remove('active');
    chip.classList.add('active');
    currentStatus = (chip.dataset['status'] as Status | 'all') ?? 'proposed';
    selectedId = null;
    resetDetail();
    void loadList();
  });
}

function resetDetail(): void {
  $detail.innerHTML = '<div class="empty"><div class="big">📋</div><p>Select a proposal to review.</p></div>';
}
el<HTMLButtonElement>('refresh').addEventListener('click', () => void loadList());

// --- utils -----------------------------------------------------------------

function short(loc: string): string {
  return loc.replace(/^getByLabel:/, '').replace(/^getByRole:/, '').slice(0, 40);
}
function fmtDate(iso: string): string {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString();
}
function escapeHtml(v: string): string {
  return v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
function escapeAttr(v: string): string {
  return escapeHtml(v);
}

void loadList();
