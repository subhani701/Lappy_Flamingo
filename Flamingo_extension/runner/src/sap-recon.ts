// SAP reconnaissance (Phase S0, docs/design/sapcapture.md) — read-only,
// answers the design doc's own three gating questions with LIVE evidence
// before any SAP-specific capture code gets written:
//
//   1. Is the form inside an iframe/frameset?
//   2. Does it emit roles/labels, or is it table-soup (thin accessibility)?
//   3. Do interactions post back to the server (full re-render)? — NOT
//      automated here (needs a specific interaction to watch); this script
//      reports everything that CAN be answered from the page as it sits.
//
// Research backing (2026-08-09): SAP's own Unified Rendering engine trends
// toward single-document rendering in modern systems, but frame/splitter
// usage is confirmed to vary by transaction — don't assume one capture
// generalizes. SAPUI5 auto-generates ids (`__page0`) that are documented as
// UNSTABLE; this script flags any such id it sees among the candidate
// controls so a human reviewing the report knows not to trust it.
//
// Usage:  npm run sap-recon   (Chrome on the CDP port, logged in, SAP screen open)

import { chromium, type Page } from 'playwright-core';

const CDP_URL = process.env['CDP_URL'] ?? 'http://localhost:9222';

function pickFormTab(pages: Page[]): Page | undefined {
  return pages.find((p) => {
    const url = p.url();
    return url.startsWith('http') && !url.includes('accounts.google.com') && !url.includes('chrome://');
  });
}

interface FrameReport {
  count: number;
  frames: Array<{ tag: string; name: string | null; src: string | null; sameOrigin: boolean; controlCount: number | null }>;
}

interface DensityReport {
  totalElements: number;
  roleAttrCount: number;
  labelCount: number;
  ariaLabelCount: number;
  formControlCount: number;
  unstableAutoIds: string[]; // first few UI5-style __xxx0 ids seen, if any
}

// Serialised into the page. `any` throughout — the runner's tsconfig carries
// no DOM lib (same convention as inspect.ts).
function inspectFrames(): FrameReport {
  const doc = (globalThis as unknown as { document: any }).document;
  const frameEls = Array.from(doc.querySelectorAll('iframe, frame') as ArrayLike<any>);
  const frames = frameEls.map((f: any) => {
    let sameOrigin = false;
    let controlCount: number | null = null;
    try {
      const cd = f.contentDocument;
      if (cd) {
        sameOrigin = true;
        controlCount = cd.querySelectorAll('input,select,textarea,button,[role]').length;
      }
    } catch {
      sameOrigin = false;
    }
    return { tag: f.tagName.toLowerCase(), name: f.getAttribute('name'), src: f.getAttribute('src'), sameOrigin, controlCount };
  });
  return { count: frames.length, frames };
}

function inspectDensity(): DensityReport {
  const doc = (globalThis as unknown as { document: any }).document;
  const all = Array.from(doc.querySelectorAll('*') as ArrayLike<any>);
  const UNSTABLE = /^(__[a-zA-Z]+\d+)(--[\w-]+)*$/;
  const unstableAutoIds: string[] = [];
  for (const el of all) {
    const id = el.id as string | undefined;
    if (id && UNSTABLE.test(id) && unstableAutoIds.length < 8) unstableAutoIds.push(id);
  }
  return {
    totalElements: all.length,
    roleAttrCount: doc.querySelectorAll('[role]').length,
    labelCount: doc.querySelectorAll('label').length,
    ariaLabelCount: doc.querySelectorAll('[aria-label]').length,
    formControlCount: doc.querySelectorAll('input,select,textarea,button').length,
    unstableAutoIds,
  };
}

async function main(): Promise<void> {
  const browser = await chromium.connectOverCDP(CDP_URL);
  const page = pickFormTab(browser.contexts()[0]?.pages() ?? []);
  if (!page) throw new Error('No SAP tab found. Open the target screen (logged in) in the CDP Chrome first.');
  console.log(`Target tab: ${page.url().slice(0, 100)}\n`);

  await page.evaluate('globalThis.__name = globalThis.__name || function (f) { return f; };');

  const frames = (await page.evaluate(inspectFrames)) as FrameReport;
  const density = (await page.evaluate(inspectDensity)) as DensityReport;

  console.log('Q1 — Is the form inside an iframe/frameset?');
  console.log('─'.repeat(60));
  if (frames.count === 0) {
    console.log('  No <iframe>/<frame> elements found — this screen is a SINGLE');
    console.log('  document. Frame-aware capture (S1) is NOT needed for this one.');
  } else {
    console.log(`  ${frames.count} frame(s) found — frame-aware capture (S1) IS needed:`);
    for (const f of frames.frames) {
      console.log(`   - <${f.tag}> name=${f.name ?? '—'} src=${(f.src ?? '—').slice(0, 70)}`);
      console.log(`     same-origin: ${f.sameOrigin}  controls inside: ${f.controlCount ?? 'n/a (cross-origin)'}`);
    }
    const crossOrigin = frames.frames.filter((f) => !f.sameOrigin);
    if (crossOrigin.length > 0) {
      console.log(
        `  ⚠ ${crossOrigin.length} cross-origin frame(s) — this runner (Playwright) can still reach them via ` +
          `page.frames()/frame.evaluate() natively. The EXTENSION cannot reach them via deep-query.ts's ` +
          `contentDocument path; closing that specific gap needs manifest.json's all_frames:true (already on) ` +
          `plus a frame-to-frame messaging bridge — not built, since until this run there was no evidence any ` +
          `real target had one. Worth building now if this frame actually holds fields you need to fill.`,
      );
    }
  }

  console.log('\nQ2 — Roles/labels, or table-soup?');
  console.log('─'.repeat(60));
  const roleRatio = density.totalElements > 0 ? density.roleAttrCount / density.totalElements : 0;
  console.log(`  total elements: ${density.totalElements}`);
  console.log(`  [role] attrs  : ${density.roleAttrCount}  (${(roleRatio * 100).toFixed(1)}% of elements)`);
  console.log(`  <label>       : ${density.labelCount}`);
  console.log(`  [aria-label]  : ${density.ariaLabelCount}`);
  console.log(`  form controls : ${density.formControlCount}`);
  console.log(
    roleRatio < 0.02
      ? '  → THIN (classic ITS webgui shape): lean on proximity-label fallback + id-pattern locators.'
      : '  → Reasonably rich accessibility markup — the existing label/role-first capture should work as-is.',
  );
  if (density.unstableAutoIds.length > 0) {
    console.log(`  ⚠ SAPUI5-style auto-generated ids seen (documented UNSTABLE, already excluded from locator fallback chains): ${density.unstableAutoIds.join(', ')}`);
  }

  console.log('\nQ3 — Server round-trips on interaction?');
  console.log('─'.repeat(60));
  console.log('  Not automated (needs a specific interaction to watch). Manually:');
  console.log('  click a dropdown/tab and watch DevTools Network for a POST + whole-frame reload.');
  console.log('  If present: raise per-interaction wait / expect re-navigation restore (S2).');

  process.exit(0);
}

main().catch((error: unknown) => {
  console.error('\nsap-recon failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
