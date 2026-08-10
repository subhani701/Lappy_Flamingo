// The in-page DOM extraction algorithm — factored out so it has exactly ONE
// implementation shared by both callers instead of two copies drifting apart:
//   - runner/src/capture/extract.ts calls this BY REFERENCE via Playwright's
//     page.evaluate(fn), which serializes the function and runs it in the page;
//   - the extension's content script calls it directly (it's already running
//     in-page — no serialization boundary at all).
//
// This file must stay a fully self-contained, dependency-free browser function:
// no imports from Node, no imports from anything that isn't itself plain DOM
// API surface. Playwright's page.evaluate(fn) re-parses fn.toString() and runs
// it fresh in the browser context, so a closure over an external import
// wouldn't survive the trip — everything this needs is nested inside.
//
// Recursion into shadow DOM and same-origin iframes: each discovered root
// (the main document, every OPEN shadow root, every reachable same-origin
// iframe's document) runs the exact same extraction pass, and the results are
// concatenated. A CLOSED shadow root returns `null` from `.shadowRoot` by
// browser spec — not a gap this code can close, a platform guarantee.
// A cross-origin iframe throws on `.contentDocument` access — caught and
// skipped, exactly like `discoverFrameFields` already does for capture-only
// visibility into those frames elsewhere.

import type { RawControl } from '../model/form-model.js';
import type { NameEvidence } from '../model/name-resolver.js';

type Root = Document | ShadowRoot;

export function extractRawControlsInPage(): RawControl[] {
  const out: RawControl[] = [];
  for (const root of collectRoots(document)) out.push(...extractFromRoot(root));
  return out;
}

// Every root the page actually offers: the main document, plus every OPEN
// shadow root and same-origin iframe document reachable from it, recursively.
function collectRoots(root: Root): Root[] {
  const found: Root[] = [root];
  for (const el of Array.from(root.querySelectorAll('*'))) {
    const shadow = (el as Element & { shadowRoot?: ShadowRoot | null }).shadowRoot;
    if (shadow) found.push(...collectRoots(shadow));
    if (el.tagName.toLowerCase() === 'iframe') {
      try {
        const doc = (el as HTMLIFrameElement).contentDocument;
        if (doc) found.push(...collectRoots(doc));
      } catch {
        // Cross-origin — inaccessible by the same-origin policy. Not a bug;
        // discoverFrameFields elsewhere reports these as "seen but unreachable".
      }
    }
  }
  return found;
}

function extractFromRoot(scopeRoot: Root): RawControl[] {
  const clean = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
  const textOf = (el: Element | null): string => clean(el?.textContent);
  const visible = (el: Element): boolean => el.getClientRects().length > 0;

  const accName = (el: Element): string => {
    const al = clean(el.getAttribute('aria-label'));
    if (al) return al;
    const lb = el.getAttribute('aria-labelledby');
    if (lb) {
      const t = lb.split(/\s+/).map((id) => textOf(scopeRoot.getElementById(id))).filter(Boolean).join(' ');
      if (t) return t;
    }
    const id = (el as HTMLElement).id;
    if (id) {
      const lab = scopeRoot.querySelector(`label[for="${CSS.escape(id)}"]`);
      if (lab) return textOf(lab);
    }
    const wrap = el.closest('label');
    if (wrap) return clean(wrap.textContent);
    return '';
  };

  // Nearest short text preceding the element (enterprise forms render the label
  // as a sibling: `<div>POL *</div><input>`). Walks previous siblings up the tree.
  const proximityLabel = (el: Element): string => {
    let node: Element | null = el;
    for (let hop = 0; hop < 5 && node; hop++) {
      let sib: Element | null = node.previousElementSibling;
      while (sib) {
        if (!sib.querySelector('input,select,textarea,button')) {
          const t = textOf(sib).replace(/\*$/, '').trim();
          if (t && t.length <= 60) return t;
        }
        sib = sib.previousElementSibling;
      }
      node = node.parentElement;
    }
    return '';
  };

  const sectionOf = (el: Element): string => {
    const legend = el.closest('fieldset')?.querySelector('legend');
    if (legend) return textOf(legend);
    const heads = Array.from(scopeRoot.querySelectorAll('h1,h2,h3,[role="heading"]')).filter(visible);
    let best = '';
    for (const h of heads) if (h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) best = textOf(h);
    return best;
  };

  // --- multi-source name evidence (fused in Node/background by name-resolver.ts) --------
  const resolveRef = (ids: string | null): string =>
    !ids ? '' : ids.split(/\s+/).map((id) => textOf(scopeRoot.getElementById(id))).filter(Boolean).join(' ');

  const legendOf = (el: Element): string => textOf(el.closest('fieldset')?.querySelector('legend') ?? null);

  // The column (and row) header of the control's grid cell.
  const tableHeaderOf = (el: Element): string => {
    const cell = el.closest('td, th');
    const table = el.closest('table');
    if (!cell || !table || !cell.parentElement) return '';
    const idx = Array.from(cell.parentElement.children).indexOf(cell);
    const headRow = table.querySelector('thead tr') ?? table.querySelector('tr');
    const th = headRow?.children[idx];
    return th ? textOf(th) : '';
  };

  // A run of >=2 same-type sibling inputs sharing one labelled container
  // (dimensions L×B×H, date parts). Splits the container label into per-position
  // tokens when the count matches. General — never hardcodes a field.
  const groupOf = (el: Element): { label?: string; index: number; count: number; placeholder?: string; token?: string } | undefined => {
    let container: Element | null = el.parentElement;
    for (let i = 0; i < 4 && container; i++) {
      const same = Array.from(container.querySelectorAll('input')).filter(
        (x) => (x.getAttribute('type') || 'input') === (el.getAttribute('type') || 'input') && x.getClientRects().length > 0,
      );
      if (same.length >= 2 && same.length <= 6 && same.includes(el as HTMLInputElement)) {
        const index = same.indexOf(el as HTMLInputElement);
        const label = proximityLabel(container) || sectionOf(container) || '';
        const parts = label.split(/[\s×x*/,\-–—]+/).filter(Boolean);
        const token = parts.length === same.length ? parts[index] : undefined;
        return { label: label || undefined, index, count: same.length, placeholder: el.getAttribute('placeholder') || undefined, token };
      }
      container = container.parentElement;
    }
    return undefined;
  };

  // The nearest ancestor's row-scoped container class (F3). This React portal
  // wraps each field's popover in `popover-container-<field>` and, inside a
  // repeatable section, `popover-container-<field>_<rowIndex>_…` — which is UNIQUE
  // per row even when the placeholder ("Select Type") is shared. A UI-framework
  // class, not a field name, so this is general, not a hardcode.
  const containerClassOf = (el: Element): string | undefined => {
    let a: Element | null = el.parentElement;
    for (let i = 0; i < 8 && a; i++) {
      const m = (a.getAttribute('class') || '').match(/popover-container-[\w]+/i);
      if (m) return m[0];
      a = a.parentElement;
    }
    return undefined;
  };

  const evidenceFor = (el: Element): NameEvidence => {
    const id = (el as HTMLElement).id;
    return {
      ariaLabel: clean(el.getAttribute('aria-label')) || undefined,
      ariaLabelledby: resolveRef(el.getAttribute('aria-labelledby')) || undefined,
      labelFor: id ? textOf(scopeRoot.querySelector(`label[for="${CSS.escape(id)}"]`)) || undefined : undefined,
      wrappingLabel: el.closest('label') ? clean(el.closest('label')!.textContent) || undefined : undefined,
      ariaDescribedby: resolveRef(el.getAttribute('aria-describedby')) || undefined,
      tableHeader: tableHeaderOf(el) || undefined,
      legend: legendOf(el) || undefined,
      section: sectionOf(el) || undefined,
      proximity: proximityLabel(el) || undefined,
      placeholder: el.getAttribute('placeholder') || undefined,
      ownText: el.tagName.toLowerCase() === 'button' ? textOf(el) || undefined : undefined,
      group: groupOf(el),
      containerClass: containerClassOf(el),
    };
  };

  const optionsOf = (el: Element): string[] | undefined => {
    if (el.tagName.toLowerCase() === 'select') {
      const opts = Array.from((el as HTMLSelectElement).options).map((o) => clean(o.text)).filter(Boolean);
      return opts.length ? opts : undefined;
    }
    // <input list="id"> backed by <datalist id="id"><option value=...> — a
    // native known-value set the extractor otherwise never looks at.
    const listId = el.getAttribute('list');
    if (listId) {
      const datalist = scopeRoot.getElementById(listId);
      if (datalist && datalist.tagName.toLowerCase() === 'datalist') {
        const opts = Array.from(datalist.querySelectorAll('option')).map((o) => clean(o.getAttribute('value') || o.textContent)).filter(Boolean);
        if (opts.length) return opts;
      }
    }
    const owns = el.getAttribute('aria-controls') || el.getAttribute('aria-owns');
    if (owns) {
      const box = scopeRoot.getElementById(owns);
      if (box) {
        const opts = Array.from(box.querySelectorAll('[role="option"], option, li')).map(textOf).filter(Boolean);
        return opts.length ? opts : undefined;
      }
    }
    return undefined;
  };

  const locatorFor = (name: string, role: string): string => (name ? `getByLabel:${name}` : role ? `getByRole:${role}` : '');

  // `<input type=submit|button>` is a void element — its visible name is the
  // `value` attribute, never textContent (which is always ''). Reading only
  // textContent silently produces an empty/wrong name for these.
  const buttonTextOf = (el: Element): string => (el.tagName.toLowerCase() === 'input' ? clean((el as HTMLInputElement).value) : textOf(el));

  // Language-independent submit signal, checked BEFORE the English word list
  // below: native `type=submit`, or a `<button>` with no explicit type inside a
  // `<form>` (HTML's default button type is submit).
  const isSubmitByType = (b: Element): boolean => {
    const tag = b.tagName.toLowerCase();
    const type = (b.getAttribute('type') || '').toLowerCase();
    if (tag === 'input') return type === 'submit';
    if (tag === 'button') return type === 'submit' || (!type && Boolean(b.closest('form')));
    return false;
  };

  // --- form root: an OPEN modal dialog WINS. Otherwise: the ancestor of the
  //     primary action button that holds a heading. A shadow root has no
  //     `.body` — its own root element stands in for it.
  // For a Document, the default search boundary is <body>. For a ShadowRoot,
  // it must be the ShadowRoot ITSELF, not its host element — querySelectorAll
  // on the host only sees its LIGHT DOM children, never the shadow tree the
  // host encapsulates, so searching from the host would silently find nothing.
  const isDocumentRoot = scopeRoot instanceof Document;
  const scopeDefault: Element | ShadowRoot = isDocumentRoot ? (scopeRoot as Document).body : scopeRoot;
  const SUBMIT_RE = /^(save|submit|create|book|confirm|update|place|send)\b/i;
  const submitCandidates = Array.from(scopeRoot.querySelectorAll('button, input[type="submit"], input[type="button"]')).filter(visible);
  const submit = submitCandidates.find(isSubmitByType) ?? submitCandidates.find((b) => SUBMIT_RE.test(buttonTextOf(b)));
  const openDialogs = Array.from(scopeRoot.querySelectorAll('[role="dialog"]')).filter(visible);
  let root: Element | ShadowRoot = openDialogs[openDialogs.length - 1] ?? scopeDefault;
  // Narrowing to the submit button's heading-bearing ancestor only makes sense
  // for a real page (nav/sidebar noise to exclude) — a shadow root is already
  // one cohesive, self-contained widget with nothing to narrow away from.
  if (isDocumentRoot && root === scopeDefault && submit) {
    let a: Element | null = submit.parentElement;
    while (a && a !== scopeDefault) {
      if (a.querySelector('h1,h2,h3,[role="heading"]')) { root = a; break; }
      a = a.parentElement;
    }
  }

  const out: RawControl[] = [];
  const claimed = new Set<Element>(); // buttons already folded into a group

  // --- 1. button-groups: a run of >=3 short-named option buttons, clustered by
  //        their nearest COMMON ancestor (buttons are often each in a wrapper,
  //        so "same immediate parent" misses them — Incoterms). ---
  const ACTION = /^(add|save|submit|cancel|close|reset|create|confirm|book|update|view|recommend|export|document|next|back|search|delete|remove|edit|upload|choose|select\b)/i;
  const optButtons = Array.from(root.querySelectorAll('button')).filter((b) => {
    if (!visible(b)) return false;
    const n = textOf(b);
    return Boolean(n) && n.length <= 20 && !ACTION.test(n);
  });
  // A ShadowRoot has no `.parentElement` to bound the upward walk against —
  // the hop-count cap alone bounds it in that case, which is fine: a shadow
  // root is already a small, self-contained scope.
  const rootBoundary = root instanceof Element ? root.parentElement : null;
  const containerOf = (b: Element): Element | null => {
    let a: Element | null = b.parentElement;
    for (let i = 0; i < 6 && a && a !== rootBoundary; i++) {
      if (optButtons.filter((c) => a!.contains(c)).length >= 3) return a;
      a = a.parentElement;
    }
    return null;
  };
  const clusters = new Map<Element, HTMLButtonElement[]>();
  for (const b of optButtons) {
    const c = containerOf(b);
    if (c) clusters.set(c, [...(clusters.get(c) ?? []), b as HTMLButtonElement]);
  }
  for (const [container, btns] of clusters) {
    if (btns.length < 3) continue;
    btns.forEach((b) => claimed.add(b));
    const options = btns.map((b) => textOf(b)).filter(Boolean);
    const active = btns.find((b) => b.getAttribute('aria-pressed') === 'true' || b.getAttribute('aria-selected') === 'true' || /(^|\s)(active|selected)(\s|$)/.test(b.className));
    const name = proximityLabel(container) || sectionOf(container) || 'options';
    out.push({
      tag: 'div', role: 'group', accessibleName: name, options, value: active ? textOf(active) : undefined,
      section: sectionOf(container) || undefined, composite: 'button-group', locator: locatorFor(name, 'group'), evidence: { ariaLabel: name },
    });
  }

  // --- 1b. tile-groups: option tiles with cursor:pointer (Mode of Shipment,
  //         Direction, Enquiry Type) — a container whose children are ALL short
  //         clickable tiles. Active tile carries a *primary*-ish class. ---
  const isTile = (e: Element): boolean => {
    const tag = e.tagName.toLowerCase();
    if (['input', 'select', 'textarea', 'button', 'label'].includes(tag)) return false;
    if (e.querySelector('input,select,textarea,button,[role="checkbox"],[role="radio"]')) return false;
    if (getComputedStyle(e as HTMLElement).cursor !== 'pointer') return false;
    const t = clean(e.textContent);
    return Boolean(t) && t.length <= 32;
  };
  for (const el of Array.from(root.querySelectorAll('div, ul, [role="radiogroup"], [role="group"]'))) {
    const kids = Array.from(el.children);
    if (kids.length < 2 || kids.length > 8) continue;
    const tiles = kids.filter(isTile);
    if (tiles.length < 2 || tiles.length !== kids.length) continue;
    const options = tiles.map((t) => clean(t.textContent)).filter(Boolean);
    if (new Set(options).size < 2) continue;
    const active = tiles.find((t) => /(^|[\s-])(primary|selected|active)([\s-]|$)/.test(t.className) || Boolean(t.querySelector('[class*="primary"]:not([class*="muted"])')));
    const name = proximityLabel(el) || sectionOf(el) || 'options';
    out.push({
      tag: 'div', role: 'group', accessibleName: name, options, value: active ? clean(active.textContent) : undefined,
      section: sectionOf(el) || undefined, composite: 'button-group', locator: locatorFor(name, 'group'), evidence: { ariaLabel: name },
    });
  }

  // --- 1c. native radio-groups: HTML groups radio buttons by a shared `name`
  //         attribute — NOT by role=radiogroup. Without this pass each radio in
  //         a group is captured as its own disconnected field with no `options`. ---
  const radioLabel = (el: HTMLInputElement): string => {
    const id = el.id;
    if (id) {
      const lab = scopeRoot.querySelector(`label[for="${CSS.escape(id)}"]`);
      if (lab) return textOf(lab);
    }
    const wrap = el.closest('label');
    if (wrap) return clean(wrap.textContent);
    return proximityLabel(el);
  };
  const commonAncestor = (elements: Element[]): Element => {
    let a: Element = elements[0]!;
    while (a.parentElement && !elements.every((e) => a.contains(e))) a = a.parentElement;
    return a;
  };
  const radiosByName = new Map<string, HTMLInputElement[]>();
  for (const el of Array.from(root.querySelectorAll('input[type="radio"]'))) {
    if (!visible(el)) continue;
    const name = el.getAttribute('name');
    if (!name) continue;
    radiosByName.set(name, [...(radiosByName.get(name) ?? []), el as HTMLInputElement]);
  }
  for (const [, radios] of radiosByName) {
    if (radios.length < 2) continue;
    radios.forEach((r) => claimed.add(r));
    const container = commonAncestor(radios);
    const options = radios.map(radioLabel).filter(Boolean);
    const activeIdx = radios.findIndex((r) => r.checked);
    const name = proximityLabel(radios[0]!.closest('label') ?? radios[0]!) || proximityLabel(container) || sectionOf(container) || 'options';
    out.push({
      tag: 'div', role: 'radiogroup', accessibleName: name, options,
      value: activeIdx >= 0 ? options[activeIdx] : undefined,
      section: sectionOf(container) || undefined, composite: 'button-group', locator: locatorFor(name, 'group'), evidence: { ariaLabel: name },
    });
  }

  // --- 2. standard field controls (bare action buttons excluded) ---
  const SELECTOR =
    'input, textarea, select, [role="combobox"], [role="checkbox"], [role="radio"], [role="switch"], [role="spinbutton"], [role="textbox"], button[aria-haspopup], button[role="combobox"]';
  const NON_FIELD_INPUT_TYPES = new Set(['submit', 'button', 'reset', 'image', 'hidden']);
  const isCredentialField = (el: Element): boolean => {
    if ((el.getAttribute('type') || '').toLowerCase() === 'password') return true;
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    return ac === 'current-password' || ac === 'new-password';
  };
  const seen = new Set<Element>();
  for (const el of Array.from(root.querySelectorAll(SELECTOR))) {
    if (seen.has(el) || claimed.has(el) || !visible(el)) continue;
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' && NON_FIELD_INPUT_TYPES.has((el.getAttribute('type') || '').toLowerCase())) continue;
    seen.add(el);
    const role = el.getAttribute('role') ?? undefined;
    const placeholder = el.getAttribute('placeholder') ?? undefined;
    const rawName = accName(el);
    const genericName = /^(dropdown|select|choose|search|combobox|option|picker|--)$/i.test(rawName.trim());
    const name = (genericName ? '' : rawName) || proximityLabel(el) || (tag === 'button' ? textOf(el) : '') || placeholder || '';
    if (tag === 'button' && !name) continue;
    const input = el as HTMLInputElement;
    out.push({
      tag,
      type: el.getAttribute('type') ?? undefined,
      role,
      accessibleName: name,
      label: proximityLabel(el) || undefined,
      placeholder,
      required: el.hasAttribute('required') || el.getAttribute('aria-required') === 'true' || undefined,
      disabled: input.disabled === true || el.getAttribute('aria-disabled') === 'true' || undefined,
      readonly: el.hasAttribute('readonly') || el.getAttribute('aria-readonly') === 'true' || undefined,
      value: !isCredentialField(el) && input.value != null && input.value !== '' ? String(input.value) : undefined,
      options: optionsOf(el),
      ariaHasPopup: el.getAttribute('aria-haspopup') ?? undefined,
      ariaExpanded: el.getAttribute('aria-expanded') === 'true' ? true : undefined,
      ariaAutocomplete: el.getAttribute('aria-autocomplete') ?? undefined,
      listboxId: el.getAttribute('aria-controls') || el.getAttribute('aria-owns') || undefined,
      section: sectionOf(el) || undefined,
      domId: (el as HTMLElement).id || undefined,
      nameAttr: el.getAttribute('name') || undefined,
      dataField: el.closest('[data-field]')?.getAttribute('data-field') || undefined,
      containerClass: containerClassOf(el),
      locator: locatorFor(name, role ?? tag),
      evidence: evidenceFor(el),
    });
  }
  return out;
}

// The form's submit button name and heading for ONE root — for assembling the
// draft's `submit` locator and `readySelector`. Kept separate from controls
// (submit is an action, not a field). Only run against the MAIN document by
// callers — a form spanning a shadow root/iframe still has one page-level
// submit action, which is what matters for readySelector/submit assembly.
export function extractFormMetaInPage(): { submitName: string; heading: string } {
  const clean = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
  const visible = (el: Element): boolean => el.getClientRects().length > 0;
  const buttonTextOf = (el: Element): string => (el.tagName.toLowerCase() === 'input' ? clean((el as HTMLInputElement).value) : clean(el.textContent));
  const isSubmitByType = (b: Element): boolean => {
    const tag = b.tagName.toLowerCase();
    const type = (b.getAttribute('type') || '').toLowerCase();
    if (tag === 'input') return type === 'submit';
    if (tag === 'button') return type === 'submit' || (!type && Boolean(b.closest('form')));
    return false;
  };
  const SUBMIT_RE = /^(save|submit|create|book|confirm|update|place|send)\b/i;
  const openDialogs = Array.from(document.querySelectorAll('[role="dialog"]')).filter(visible);
  let root: Element = openDialogs[openDialogs.length - 1] ?? document.body;
  const submitCandidates = Array.from(root.querySelectorAll('button, input[type="submit"], input[type="button"]')).filter(visible);
  const submit = submitCandidates.find(isSubmitByType) ?? submitCandidates.find((b) => SUBMIT_RE.test(buttonTextOf(b)));
  if (root === document.body && submit) {
    let a: Element | null = submit.parentElement;
    while (a && a !== document.body) {
      if (a.querySelector('h1,h2,h3,[role="heading"]')) { root = a; break; }
      a = a.parentElement;
    }
  }
  const heading = root.querySelector('h1,h2,h3,[role="heading"]');
  return { submitName: submit ? buttonTextOf(submit) : '', heading: heading ? clean(heading.textContent) : '' };
}
