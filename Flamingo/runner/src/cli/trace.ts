// Instrumented trace of the fill pipeline (evidence, not fixes).
//
// Runs the recipe's fill sequence against the live form, and around EVERY action
// records: trace id, timestamp, URL, active document, the open dialog + its
// headings (the "form identity"), focused element, the target the locator
// resolves to (tag/id/aria/placeholder/value/rect/outerHTML + CDP backendNodeId),
// coverage (elementFromPoint at the click point), attached/visible, value before
// and after typing, whether it persisted, DOM mutations after each click, and
// focus/URL changes — with a screenshot at each point.
//
// It computes a "form signature" (dialog heading + org value) and flags the FIRST
// step where the signature diverges from the fresh New-Suspect form, then STOPS.
//
// Output: portals/<portal>/traces/<traceId>/trace.jsonl + NN-*.png screenshots.
// Usage:  npm run trace -- <portalId> <formId> [csvFile]

import { chromium, type Page } from 'playwright-core';
import { fileURLToPath } from 'node:url';
import { readFileSync, mkdirSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import { readCsvOrXlsx } from '../lib/csv.js';
import { portalPaths, resolveCsv } from '../lib/portal-paths.js';
import { cdpTrustedInput, monitorDomBridge } from '../capture/trusted-input.js';
import { runComboboxStrategy, runFillStrategy, inputFor } from '../../../shared/runtime/widget-strategies.js';
import type { DraftRecipe } from '../../../shared/recipe/recipe.js';

const CDP_URL = 'http://localhost:9222';
const MONITOR_BUNDLE = fileURLToPath(new URL('../../../extension/dist/monitor.js', import.meta.url));

// In-page instrumentation: mutation recorder + snapshot helpers. Injected once.
const INSTRUMENT = `
window.__vt = {
  muts: [], obs: null,
  start() {
    this.muts = [];
    if (this.obs) this.obs.disconnect();
    this.obs = new MutationObserver((list) => {
      for (const m of list) this.muts.push({
        type: m.type,
        target: (m.target.nodeName || '').toLowerCase() + (m.target.id ? '#' + m.target.id : ''),
        added: m.addedNodes.length, removed: m.removedNodes.length, attr: m.attributeName || null,
      });
    });
    this.obs.observe(document.documentElement, { subtree: true, childList: true, attributes: true,
      attributeFilter: ['role','data-state','aria-expanded','value','class'] });
  },
  drain() { const m = this.muts.slice(0, 60); this.muts = []; return { count: m.length, sample: m.slice(0, 20) }; },
  desc(a) { return a ? { tag: (a.tagName||'').toLowerCase(), id: a.id || null,
    aria: a.getAttribute ? a.getAttribute('aria-label') : null,
    value: ('value' in a) ? a.value : null } : null; },
  active() { return this.desc(document.activeElement); },
  formSig() {
    const dlg = Array.from(document.querySelectorAll('[role="dialog"]')).filter(x => x.getClientRects().length);
    const heads = Array.from(document.querySelectorAll('h1,h2,h3')).map(h => (h.textContent||'').trim()).filter(Boolean).slice(0,4);
    let org = null;
    for (const l of document.querySelectorAll('label')) {
      const t = (l.textContent||'').replace(/\\s*\\*\\s*$/, '').trim();
      if (t === 'Organization Name') { let s = l.parentElement; while (s) { const i = s.querySelector('input'); if (i) { org = i.value; break; } s = s.parentElement; } }
    }
    return { url: location.href, dialogs: dlg.length, headings: heads, orgValue: org };
  },
  target(loc) {
    document.querySelectorAll('[data-vt]').forEach(e => e.removeAttribute('data-vt'));
    const el = window.__voltusMonitor.resolve(loc);
    if (!el) return { found: false };
    const r = el.getBoundingClientRect();
    const cx = r.x + r.width/2, cy = r.y + r.height/2;
    const hit = document.elementFromPoint(cx, cy);
    el.setAttribute('data-vt', '1');
    return { found: true, tag: el.tagName.toLowerCase(), id: el.id || null,
      aria: el.getAttribute('aria-label'), placeholder: el.getAttribute('placeholder'),
      value: ('value' in el) ? el.value : null,
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      center: { x: Math.round(cx), y: Math.round(cy) },
      attached: document.contains(el), visible: el.getClientRects().length > 0,
      hitIsTarget: !!(hit && (hit === el || el.contains(hit) || hit.contains(el))),
      hitTag: hit ? hit.tagName.toLowerCase() + (hit.id ? '#' + hit.id : '') : null,
      outerHTML: el.outerHTML.replace(/\\s+/g, ' ').slice(0, 180) };
  },
};
`;

async function main(): Promise<void> {
  const [, , portalArg, formArg, csvArg] = process.argv;
  if (!portalArg || !formArg) throw new Error('Usage: npm run trace -- <portalId> <formId> [csvFile]');
  const paths = portalPaths(portalArg, formArg);
  const { rows } = readCsvOrXlsx(resolveCsv(paths.dataDir, csvArg));
  const record = rows[0];
  if (!record) throw new Error('no CSV rows');
  const draft = JSON.parse(readFileSync(paths.draft, 'utf8')) as DraftRecipe;

  const traceId = `t${String(process.pid)}-${process.hrtime.bigint().toString().slice(-8)}`;
  const dir = path.join(paths.portalDir, 'traces', traceId);
  mkdirSync(dir, { recursive: true });
  const jsonl = path.join(dir, 'trace.jsonl');
  let seq = 0;

  const browser = await chromium.connectOverCDP(CDP_URL);
  const page = pickFormTab(browser.contexts()[0]?.pages() ?? []);
  if (!page) throw new Error('No form tab open.');
  const cdp = await page.context().newCDPSession(page);
  await page.evaluate(readFileSync(MONITOR_BUNDLE, 'utf8'));
  await page.evaluate('globalThis.__name = globalThis.__name || function (f) { return f; };');
  await page.evaluate(INSTRUMENT);

  const log = (event: string, data: Record<string, unknown>): void => {
    const line = { seq: seq++, traceId, ts: new Date().toISOString(), event, ...data };
    appendFileSync(jsonl, JSON.stringify(line) + '\n');
  };
  const shot = async (label: string): Promise<string> => {
    const file = path.join(dir, `${String(seq).padStart(2, '0')}-${label}.png`);
    await page.screenshot({ path: file }).catch(() => {});
    return path.basename(file);
  };
  const sig = (): Promise<FormSig> => page.evaluate(() => (globalThis as unknown as VT).__vt.formSig()) as Promise<FormSig>;
  const active = (): Promise<Desc> => page.evaluate(() => (globalThis as unknown as VT).__vt.active()) as Promise<Desc>;
  const targetOf = (loc: string): Promise<Target> =>
    page.evaluate((l) => (globalThis as unknown as VT).__vt.target(l), loc) as Promise<Target>;
  const backendNodeId = async (): Promise<number | null> => {
    try {
      const doc = (await cdp.send('DOM.getDocument', { depth: 0 })) as { root: { nodeId: number } };
      const q = (await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '[data-vt]' })) as { nodeId: number };
      if (!q.nodeId) return null;
      const d = (await cdp.send('DOM.describeNode', { nodeId: q.nodeId })) as { node: { backendNodeId: number } };
      return d.node.backendNodeId;
    } catch {
      return null;
    }
  };
  await page.evaluate(() => (globalThis as unknown as VT).__vt.start());
  const baseline = await sig();
  const expectedHeading = baseline.headings.includes('New Suspect');
  log('baseline', { sig: baseline, expectedHeadingPresent: expectedHeading, screenshot: await shot('baseline') });
  console.log(`\ntrace ${traceId}  →  ${path.relative(paths.portalDir, dir)}`);
  console.log(`baseline: dialogs=${baseline.dialogs} headings=${JSON.stringify(baseline.headings)} org="${baseline.orgValue}"`);

  const dom = monitorDomBridge(page);
  const wait = (ms: number): Promise<void> => page.waitForTimeout(ms);
  const trusted = draft.steps.some((s) => s.inputTier === 'cdp') ? await cdpTrustedInput(page) : null;
  const valueSteps = draft.steps.filter((s) => s.action === 'combobox' || s.action === 'fill');
  let diverged: number | null = null;
  let orgTyped: string | null = null;

  for (const step of valueSteps) {
    const value = step.bindsTo ? String((record as Record<string, unknown>)[step.bindsTo] ?? '') : '';
    const decision = { stepId: step.id, action: step.action, bindsTo: step.bindsTo, locator: step.locator.primary, strategy: step.strategy ?? null, valueFromCsv: value };

    // BEFORE: the exact DOM node the locator resolves to (backendNodeId proves
    // identity), coverage, and the form signature.
    const target = await targetOf(step.locator.primary);
    const beId = await backendNodeId();
    log('step.before', { ...decision, backendNodeId: beId, target, sig: await sig(), active: await active(), screenshot: await shot(`before-${step.id}`) });

    // RUN THE REAL production strategy, recording DOM mutations around it.
    await page.evaluate(() => (globalThis as unknown as VT).__vt.start());
    const io = { input: inputFor(step, trusted, dom), dom, wait };
    const result = step.action === 'combobox' ? await runComboboxStrategy(step, value, io) : await runFillStrategy(step, value, io);
    if (step.id === 'org-name') orgTyped = value;
    await page.waitForTimeout(400);

    // AFTER: what actually happened — read-back, signature, mutations, screenshot.
    const afterSig = await sig();
    const afterTarget = await targetOf(step.locator.primary);
    const mutations = await page.evaluate(() => (globalThis as unknown as VT).__vt.drain());
    log('step.after', { stepId: step.id, result, valueAfter: afterTarget.value, backendNodeId: await backendNodeId(), sig: afterSig, active: await active(), mutations, screenshot: await shot(`after-${step.id}`) });
    console.log(`  ${step.id} (${step.action}): ${result.ok ? 'ok' : 'FAIL:' + result.note} value="${afterTarget.value ?? ''}" | heading=${JSON.stringify(afterSig.headings)} org="${afterSig.orgValue}"`);

    // DIVERGENCE: the New-Suspect identity is lost, OR org now holds a value we
    // did NOT type (i.e. it snapped to an existing record).
    const headingLost = expectedHeading && !afterSig.headings.includes('New Suspect');
    const orgFlip = orgTyped !== null && !!afterSig.orgValue && !afterSig.orgValue.toLowerCase().includes(orgTyped.toLowerCase().slice(0, 6));
    if (diverged === null && (headingLost || orgFlip)) {
      diverged = seq;
      log('DIVERGENCE', { stepId: step.id, headingLost, orgFlip, orgTyped, nowSig: afterSig, target: afterTarget, screenshot: await shot(`DIVERGENCE-${step.id}`) });
      console.log(`\n>>> DIVERGENCE at step "${step.id}" (seq ${seq}): headingLost=${headingLost} orgFlip=${orgFlip}`);
      console.log(`    org typed="${orgTyped}"  org now="${afterSig.orgValue}"  headings=${JSON.stringify(afterSig.headings)}`);
      console.log('    STOPPING per instructions — root cause is at/just before this step.');
      break;
    }
  }

  log('end', { diverged, traceFile: jsonl });
  console.log(`\nTrace written: ${jsonl}`);
  console.log(diverged === null ? 'No divergence detected in this run.' : `First divergence at seq ${diverged}. See screenshots around it in ${dir}`);
  process.exit(0);
}

interface Desc { tag: string; id: string | null; aria: string | null; value: string | null }
interface FormSig { url: string; dialogs: number; headings: string[]; orgValue: string | null }
interface Target {
  found: boolean; tag?: string; id?: string | null; aria?: string | null; placeholder?: string | null;
  value?: string | null; rect?: { x: number; y: number; w: number; h: number }; center?: { x: number; y: number };
  attached?: boolean; visible?: boolean; hitIsTarget?: boolean; hitTag?: string | null; outerHTML?: string;
}
interface VT {
  __vt: {
    start: () => void; drain: () => { count: number; sample: unknown[] };
    active: () => Desc | null; formSig: () => FormSig; target: (l: string) => Target;
  };
  __voltusMonitor: { resolve: (l: string) => unknown };
}

function pickFormTab(pages: Page[]): Page | undefined {
  return pages.find((p) => p.url().startsWith('http') && !p.url().includes('accounts.google.com') && !p.url().includes('chrome://'));
}

main().catch((e: unknown) => {
  console.error('\ntrace failed:', e instanceof Error ? e.message : e);
  process.exit(1);
});
