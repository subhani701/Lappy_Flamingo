// DOM inspector (diagnostic, read-only). Dry-run proved getByLabel misses on
// this portal; before designing a locator strategy we need to SEE how each
// control is actually wired to its visible label. This attaches over CDP and,
// for a list of visible label texts, reports the nearest form control and every
// way it might be addressable (id, name, placeholder, aria-*, <label for>).
//
// It changes nothing on the page. Usage:  npm run inspect

import { chromium, type Page } from 'playwright-core';

const CDP_URL = 'http://localhost:9222';

// The labels dry-run could not resolve, plus the form heading for the ready
// check. These are visible texts as the normalizer paired them.
const LABELS = [
  'Enquiry',
  'POL',
  'POD',
  'Origin City',
  'Destination City',
  'Country of Origin',
  'Shipment Type',
  'Load Type',
  'Category',
  'Preferred Transit Time',
  'Additional information',
];

async function main(): Promise<void> {
  const browser = await chromium.connectOverCDP(CDP_URL);
  const context = browser.contexts()[0];
  if (!context) throw new Error('No browser context — is Chrome running with --remote-debugging-port=9222?');
  const page = pickFormTab(context.pages());
  if (!page) throw new Error('No portal tab found. Open the enquiry form (logged in) first.');
  console.log(`Form tab: ${page.url()}\n`);

  // tsx/esbuild wraps inner functions with a `__name` helper that isn't shipped
  // to the page. Define a no-op so the serialised inspector resolves it.
  await page.evaluate('globalThis.__name = globalThis.__name || function (f) { return f; };');

  const findings = (await page.evaluate(inspectInPage, LABELS)) as Finding[];

  for (const f of findings) {
    console.log('─'.repeat(60));
    if (!f.found) {
      console.log(`"${f.label}"  → no element with this visible text`);
      continue;
    }
    console.log(`"${f.label}"  (in <${f.labelTag}>${f.labelForId ? ` for="${f.labelForId}"` : ''})`);
    if (!f.control) {
      console.log('  no form control found near it');
    } else {
      const c = f.control;
      console.log(`  control: <${c.tag}${c.type ? `[type=${c.type}]` : ''}>  ${c.hops} hop(s) up`);
      console.log(`    id=${j(c.id)} name=${j(c.name)} role=${j(c.role)}`);
      console.log(`    placeholder=${j(c.placeholder)} aria-label=${j(c.ariaLabel)} aria-labelledby=${j(c.ariaLabelledby)}`);
      console.log(`    <label for> points at it: ${c.hasLabelFor}`);
    }
    if (f.snippet) console.log(`  html: ${f.snippet}`);
  }
  process.exit(0);
}

// Serialised into the page — runs in the browser, so it uses `any` for DOM
// values (the runner's tsconfig has no DOM lib) and reads globals off globalThis.
function inspectInPage(labels: string[]): unknown {
  const doc = (globalThis as unknown as { document: any }).document;
  const CONTROL_SEL = 'input,select,textarea,[role="combobox"],[role="checkbox"],[role="textbox"],[role="spinbutton"],[contenteditable="true"]';

  const ownText = (el: any): string =>
    Array.from(el.childNodes as ArrayLike<any>)
      .filter((n) => n.nodeType === 3)
      .map((n) => (n.textContent ?? '') as string)
      .join('')
      .trim();

  const norm = (s: string): string => s.replace(/\s*\*\s*$/, '').trim();

  return labels.map((label) => {
    let labelEl: any = null;
    for (const el of Array.from(doc.querySelectorAll('*') as ArrayLike<any>)) {
      if (norm(ownText(el)) === label) {
        labelEl = el;
        break;
      }
    }
    if (!labelEl) return { label, found: false };

    // Walk up to a few ancestors looking for the nearest control.
    let scope: any = labelEl.parentElement;
    let control: any = null;
    let hops = 1;
    while (scope && hops <= 4 && !control) {
      control = scope.querySelector(CONTROL_SEL);
      if (control) break;
      scope = scope.parentElement;
      hops++;
    }

    const attr = (el: any, name: string): string | null => el.getAttribute(name);
    const c = control;
    const control_info = c
      ? {
          tag: c.tagName.toLowerCase(),
          type: attr(c, 'type'),
          id: c.id || null,
          name: attr(c, 'name'),
          role: attr(c, 'role'),
          placeholder: attr(c, 'placeholder'),
          ariaLabel: attr(c, 'aria-label'),
          ariaLabelledby: attr(c, 'aria-labelledby'),
          hasLabelFor: c.id ? doc.querySelector(`label[for="${c.id}"]`) !== null : false,
          hops,
        }
      : null;

    const container = control ? control.closest('div') ?? control : labelEl;
    return {
      label,
      found: true,
      labelTag: labelEl.tagName.toLowerCase(),
      labelForId: attr(labelEl, 'for'),
      control: control_info,
      snippet: (container.outerHTML as string).replace(/\s+/g, ' ').slice(0, 260),
    };
  });
}

interface Finding {
  label: string;
  found: boolean;
  labelTag?: string;
  labelForId?: string | null;
  control?: {
    tag: string;
    type: string | null;
    id: string | null;
    name: string | null;
    role: string | null;
    placeholder: string | null;
    ariaLabel: string | null;
    ariaLabelledby: string | null;
    hasLabelFor: boolean;
    hops: number;
  } | null;
  snippet?: string;
}

function j(v: string | null): string {
  return v === null || v === undefined ? '—' : `"${v}"`;
}

function pickFormTab(pages: Page[]): Page | undefined {
  return pages.find((p) => {
    const url = p.url();
    if (!url.startsWith('http')) return false;
    if (url.includes('accounts.google.com') || url.includes('chrome://')) return false;
    return true;
  });
}

main().catch((error: unknown) => {
  console.error('\nInspect failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
