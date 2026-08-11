// Rich structured page capture (Learner v2, P1b) — see LEARNER-V2-DESIGN.md §6.
//
// Replaces the flat aria-text snapshot with structured `RawControl` nodes read
// straight from the DOM. Runs entirely in the page via CDP (page.evaluate), so it
// sees computed labels, options, aria state, and visibility. It captures only the
// CURRENT state; the exploration engine (P2) will call it per discovered state.
//
// This is a hand-maintained TWIN of extension/src/learn/capture.ts, not shared
// code — page.evaluate() serializes a self-contained function with no external
// imports, so every capture-time DOM routine has to be duplicated inline here.
// Keep the two in sync when adding a capture category; a past drift between
// them (this file missing the OTHER's credential-redaction fix) is exactly the
// failure mode this note exists to prevent.
//
// TESTABILITY: the three DOM routines below (captureRawControlsInPage,
// captureFormMetaInPage, detectRepeatGroupsInPage) are plain, named, exported
// functions — NOT inline arrow functions passed straight to page.evaluate.
// Playwright accepts a real function reference and serializes it via
// `.toString()`, so `page.evaluate(captureRawControlsInPage)` behaves
// IDENTICALLY to the old `page.evaluate(() => {...})` inline form — but this
// way, extract.test.ts can `import` and call these functions directly against
// a jsdom document, no Playwright/browser needed. Same source, two execution
// paths, zero duplication between "what runs for real" and "what's tested".
//
// KNOWN GAP vs. capture.ts: no shadow-DOM / same-origin-iframe piercing here
// (capture.ts's deep-query.ts) — every selector below is a plain
// querySelectorAll, so a control inside a web component's shadow root or a
// same-origin iframe is invisible to this file specifically. Not attempted in
// this pass; flagged rather than silently left unstated.
//
// Scoping rules that keep noise out:
//   - capture only inside the FORM ROOT (the ancestor of the Submit button that
//     also holds the form heading) — excludes top-nav and the left sidebar;
//   - STANDALONE plain buttons are actions (Submit, Add New Service…), not fields
//     — only popup-triggers and collapsed button-GROUPS are captured;
//   - a run of >=3 short-named sibling buttons is collapsed into ONE button-group
//     control (Incoterms) with its options.

import type { Page } from 'playwright-core';
import type { RawControl } from '../../shared/form-model.js';
import { resolveName, disambiguate, type NameEvidence } from '../../shared/name-resolver.js';
import { buildLocatorChain, disambiguateDuplicateLocators } from '../../shared/locator-ladder.js';

// The structured control set, read straight from the CURRENT DOM state. Pure
// (no page/network access) — safe to call directly in a test against a jsdom
// document, or serialized whole into a live page via page.evaluate.
export function captureRawControlsInPage(): RawControl[] {
  const clean = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
  const textOf = (el: Element | null): string => clean(el?.textContent);
  const visible = (el: Element): boolean => el.getClientRects().length > 0;

  const buttonTextOf = (el: Element | null): string => {
    if (!el) return '';
    const aria = clean(el.getAttribute('aria-label'));
    if (aria) return aria;
    if (el.tagName.toLowerCase() === 'input') return clean(el.getAttribute('value'));
    return textOf(el);
  };
  const BUTTON_SELECTOR = 'button, input[type="submit"], input[type="button"], [role="button"]';
  const SUBMIT_RE = /^(save|submit|create|book|confirm|update|place|send)\b/i;
  const ACTION = /^(add|save|submit|cancel|close|reset|create|confirm|book|update|view|recommend|export|document|next|back|search|delete|remove|edit|upload|choose|select|validate|verify|connect|test|check|apply|ok|retry|refresh|browse|clear)\b/i;

  // A field this codebase must never persist the live value of — mirrors
  // extension/src/learn/capture.ts's isCredentialField exactly. Checks the
  // CURRENT type attribute AND the WHATWG autocomplete token — a "show
  // password" toggle changes the former but not the latter, so relying on
  // type alone leaves a TOCTOU-shaped gap right at the moment a user reveals
  // their password.
  const CREDENTIAL_AUTOCOMPLETE = new Set(['current-password', 'new-password']);
  const isCredentialField = (el: Element): boolean => {
    if ((el.getAttribute('type') || '').toLowerCase() === 'password') return true;
    return CREDENTIAL_AUTOCOMPLETE.has((el.getAttribute('autocomplete') || '').toLowerCase());
  };

  const accName = (el: Element): string => {
    const al = clean(el.getAttribute('aria-label'));
    if (al) return al;
    const lb = el.getAttribute('aria-labelledby');
    if (lb) {
      const t = lb.split(/\s+/).map((id) => textOf(document.getElementById(id))).filter(Boolean).join(' ');
      if (t) return t;
    }
    const id = (el as HTMLElement).id;
    if (id) {
      const lab = document.querySelector(`label[for="${CSS.escape(id)}"]`);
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
    const heads = Array.from(document.querySelectorAll('h1,h2,h3,[role="heading"]')).filter(visible);
    let best = '';
    for (const h of heads) if (h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) best = textOf(h);
    return best;
  };

  // --- multi-source name evidence (fused in Node by name-resolver.ts) --------
  const resolveRef = (ids: string | null): string =>
    !ids ? '' : ids.split(/\s+/).map((id) => textOf(document.getElementById(id))).filter(Boolean).join(' ');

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

  // A persistent chip/token tray beside this input — the structural signal for
  // a tag-input multi-select with no native `.multiple` to check (SAPUI5's
  // sap.m.MultiComboBox/MultiInput, react-select multi, MUI Autocomplete
  // multiple). Two conditions together, not `role="listbox"` alone: that role
  // is ALSO what a single-select combobox's OPEN OPTIONS POPUP carries.
  const tokenTrayOf = (el: Element): boolean => {
    let a: Element | null = el.parentElement;
    for (let i = 0; i < 3 && a; i++) {
      const tray = Array.from(a.querySelectorAll('[role="listbox"]')).find((t) => /token/i.test(t.getAttribute('class') || ''));
      if (tray) return true;
      a = a.parentElement;
    }
    return false;
  };

  const evidenceFor = (el: Element): NameEvidence => {
    const id = (el as HTMLElement).id;
    return {
      ariaLabel: clean(el.getAttribute('aria-label')) || undefined,
      ariaLabelledby: resolveRef(el.getAttribute('aria-labelledby')) || undefined,
      labelFor: id ? textOf(document.querySelector(`label[for="${CSS.escape(id)}"]`)) || undefined : undefined,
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
    const owns = el.getAttribute('aria-controls') || el.getAttribute('aria-owns');
    if (owns) {
      const box = document.getElementById(owns);
      if (box) {
        const opts = Array.from(box.querySelectorAll('[role="option"], option, li')).map(textOf).filter(Boolean);
        return opts.length ? opts : undefined;
      }
    }
    const listId = el.getAttribute('list');
    if (listId) {
      const datalist = document.getElementById(listId);
      if (datalist) {
        const opts = Array.from(datalist.querySelectorAll('option')).map((o) => clean(o.getAttribute('value') || o.textContent)).filter(Boolean);
        return opts.length ? opts : undefined;
      }
    }
    return undefined;
  };

  const locatorFor = (name: string, role: string): string => (name ? `getByLabel:${name}` : role ? `getByRole:${role}` : '');

  // --- form root: an OPEN modal dialog WINS. The form is a modal over a
  //     background list page; capturing the whole document grabs the background's
  //     own fields (the "Opportunity Details" bug — we were capturing the page
  //     behind the New Contact dialog). Matches the run-time monitor's activeRoot.
  //     Otherwise: the ancestor of the primary action button that holds a heading.
  const submit = Array.from(document.querySelectorAll(BUTTON_SELECTOR)).find((b) => visible(b) && SUBMIT_RE.test(buttonTextOf(b)));
  const openDialogs = Array.from(document.querySelectorAll('[role="dialog"]')).filter(visible);
  let root: Element = openDialogs[openDialogs.length - 1] ?? document.body;
  if (root === document.body && submit) {
    let a: Element | null = submit.parentElement;
    while (a && a !== document.body) {
      if (a.querySelector('h1,h2,h3,[role="heading"]')) { root = a; break; }
      a = a.parentElement;
    }
  }

  const out: RawControl[] = [];
  const claimed = new Set<Element>(); // buttons/rows already folded into a group

  // --- 0. repeat groups (line-item tables) — claim every field control inside
  //        every row of every detected cluster BEFORE any clustering pass below
  //        runs. A table/grid whose rows happen to look like 2-8 short-text,
  //        pointer-cursor cells is exactly the shape the tile-group pass (1b)
  //        clusters into a fake segmented option-group — this must run first.
  //        See detectRepeatGroupsInPage() below for the actual RepeatGroup
  //        shape; this pass only needs to know WHICH elements to exclude. ---
  const ROW_FIELD_SELECTOR = 'input, select, textarea, [role="combobox"], [role="checkbox"], [role="radio"]';
  const rowShape = (row: Element): string =>
    Array.from(row.querySelectorAll(ROW_FIELD_SELECTOR))
      .filter(visible)
      .map((c) => `${c.tagName.toLowerCase()}:${(c.getAttribute('type') || '').toLowerCase()}`)
      .join('|');
  const clusterByShape = (rows: Element[]): Element[][] => {
    const byParent = new Map<Element, Element[]>();
    for (const row of rows) {
      const p = row.parentElement;
      if (!p) continue;
      byParent.set(p, [...(byParent.get(p) ?? []), row]);
    }
    const clusters: Element[][] = [];
    for (const group of byParent.values()) {
      if (group.length < 2) continue;
      const byShape = new Map<string, Element[]>();
      for (const row of group) {
        const shape = rowShape(row);
        if (!shape) continue;
        byShape.set(shape, [...(byShape.get(shape) ?? []), row]);
      }
      let majority: Element[] = [];
      for (const g of byShape.values()) if (g.length > majority.length) majority = g;
      if (majority.length >= 2) clusters.push(majority);
    }
    return clusters;
  };
  const findRepeatRowClusters = (): Element[][] => {
    const claimedRows = new Set<Element>();
    const clusters: Element[][] = [];
    const consider = (rows: Element[]): void => {
      const fresh = rows.filter((r) => !claimedRows.has(r) && visible(r));
      for (const group of clusterByShape(fresh)) {
        group.forEach((r) => claimedRows.add(r));
        clusters.push(group);
      }
    };
    for (const table of Array.from(root.querySelectorAll('table'))) {
      const body = Array.from(table.querySelectorAll('tbody tr'));
      consider(body.length > 0 ? body : Array.from(table.querySelectorAll('tr')));
    }
    consider(Array.from(root.querySelectorAll('[role="row"]')));
    consider(Array.from(root.querySelectorAll('[data-row-index], [data-row-id], [data-testid*="row" i]')));
    return clusters;
  };
  const repeatRowClusters = findRepeatRowClusters();
  for (const rows of repeatRowClusters) {
    for (const row of rows) {
      claimed.add(row);
      for (const el of Array.from(row.querySelectorAll(ROW_FIELD_SELECTOR))) claimed.add(el);
    }
  }

  // --- 1. button-groups: a run of >=3 short-named option buttons, clustered by
  //        their nearest COMMON ancestor (buttons are often each in a wrapper,
  //        so "same immediate parent" misses them — Incoterms). ---
  // Exclude dropdown TRIGGERS (aria-haspopup / expanded / a "Value - detail" label)
  // so they aren't mis-clustered as segmented options, and a native
  // submit/reset button — clicking it as a "selected option" at fill time
  // would submit the form.
  const isTrigger = (b: Element): boolean =>
    b.hasAttribute('aria-haspopup') || b.getAttribute('aria-expanded') !== null || b.getAttribute('role') === 'combobox' || / - /.test(textOf(b));
  const isNativeSubmitOrReset = (b: Element): boolean => {
    const type = (b.getAttribute('type') || '').toLowerCase();
    return type === 'submit' || type === 'reset' || (b.tagName.toLowerCase() === 'button' && !b.getAttribute('type') && b.closest('form') !== null);
  };
  const optButtons = Array.from(root.querySelectorAll('button')).filter((b) => {
    if (!visible(b) || isTrigger(b) || claimed.has(b) || isNativeSubmitOrReset(b)) return false;
    const n = textOf(b);
    return Boolean(n) && n.length <= 20 && !ACTION.test(n);
  });
  // nearest ancestor of b that contains >=3 option buttons → the group container
  const containerOf = (b: Element): Element | null => {
    let a: Element | null = b.parentElement;
    for (let i = 0; i < 6 && a && a !== root.parentElement; i++) {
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
    return Boolean(t) && t.length <= 32; // tile labels can be short phrases ("Clearance And Delivery")
  };
  for (const el of Array.from(root.querySelectorAll('div, ul, [role="radiogroup"], [role="group"]'))) {
    if (claimed.has(el)) continue; // a detected repeat-group row — not a tile-group candidate
    const kids = Array.from(el.children);
    if (kids.length < 2 || kids.length > 8) continue;
    const tiles = kids.filter((k) => isTile(k) && !claimed.has(k));
    if (tiles.length < 2 || tiles.length !== kids.length) continue;
    const options = tiles.map((t) => clean(t.textContent)).filter(Boolean);
    if (new Set(options).size < 2) continue; // distinct labels only
    const active = tiles.find((t) => /(^|[\s-])(primary|selected|active)([\s-]|$)/.test(t.className) || Boolean(t.querySelector('[class*="primary"]:not([class*="muted"])')));
    const name = proximityLabel(el) || sectionOf(el) || 'options';
    out.push({
      tag: 'div', role: 'group', accessibleName: name, options, value: active ? clean(active.textContent) : undefined,
      section: sectionOf(el) || undefined, composite: 'button-group', locator: locatorFor(name, 'group'), evidence: { ariaLabel: name },
    });
  }

  // --- 1b-2. native radio-groups: <input type="radio"> sharing a `name`
  //           attribute — the REAL HTML mechanism for "one of N". Each option's
  //           visible text lives in its ASSOCIATED <label> (a radio is a void
  //           element with no textContent of its own). Without this pass, each
  //           radio was captured as its OWN independent field. ---
  const commonAncestor = (elements: Element[]): Element | null => {
    if (elements.length === 0) return null;
    let node: Element | null = elements[0]!;
    while (node) {
      if (elements.every((e) => node!.contains(e))) return node;
      node = node.parentElement;
    }
    return null;
  };
  const radioOptionLabel = (el: HTMLInputElement): string => {
    if (el.id) {
      const byFor = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (byFor) return clean(byFor.textContent);
    }
    const wrapping = el.closest('label');
    if (wrapping) return clean(wrapping.textContent);
    const next = el.nextSibling;
    if (next) {
      const t = clean(next.textContent);
      if (t) return t;
    }
    const prev = el.previousSibling;
    if (prev) {
      const t = clean(prev.textContent);
      if (t) return t;
    }
    return '';
  };
  const radiosByName = new Map<string, HTMLInputElement[]>();
  for (const el of Array.from(root.querySelectorAll('input[type="radio"]'))) {
    if (!visible(el) || claimed.has(el) || el.getAttribute('aria-hidden') === 'true') continue; // Radix-style hidden bubble input — see the standard-controls sweep's comment below
    const name = (el as HTMLInputElement).name;
    if (!name) continue;
    radiosByName.set(name, [...(radiosByName.get(name) ?? []), el as HTMLInputElement]);
  }
  for (const radios of radiosByName.values()) {
    if (radios.length < 2) continue;
    radios.forEach((r) => claimed.add(r));
    for (const r of radios) {
      const lab = (r.id && document.querySelector(`label[for="${CSS.escape(r.id)}"]`)) || r.closest('label');
      if (lab) claimed.add(lab);
    }
    const container = commonAncestor(radios) ?? root;
    const options = radios.map(radioOptionLabel).filter(Boolean);
    if (new Set(options).size < 2) continue;
    const checked = radios.find((r) => r.checked);
    const firstUnit = radios[0]!.closest('label') ?? radios[0]!;
    const name = proximityLabel(firstUnit) || proximityLabel(container) || sectionOf(container) || 'options';
    out.push({
      tag: 'div', role: 'group', accessibleName: name, options,
      value: checked ? radioOptionLabel(checked) : undefined,
      section: sectionOf(container) || undefined, composite: 'button-group', locator: locatorFor(name, 'group'), evidence: { ariaLabel: name },
    });
  }

  // --- 1c. otp-groups: a run of >=3 adjacent single-character <input>s (a 6-box
  //         verification-code entry) — one logical value, split across N real
  //         DOM controls. `maxlength="1"` is the load-bearing signal;
  //         `autocomplete="one-time-code"` is even more direct evidence. ---
  const isOtpBox = (e: Element): boolean =>
    e instanceof HTMLInputElement &&
    !claimed.has(e) &&
    (e.getAttribute('maxlength') === '1' || e.autocomplete === 'one-time-code') &&
    ['text', 'tel', 'number', 'password', ''].includes((e.getAttribute('type') || '').toLowerCase());
  const otpBoxes = Array.from(root.querySelectorAll('input')).filter((e) => isOtpBox(e) && visible(e));
  const otpContainerOf = (b: Element): Element | null => {
    let a: Element | null = b.parentElement;
    for (let i = 0; i < 4 && a && a !== root.parentElement; i++) {
      if (otpBoxes.filter((c) => a!.contains(c)).length >= 3) return a;
      a = a.parentElement;
    }
    return null;
  };
  const otpClusters = new Map<Element, Element[]>();
  for (const b of otpBoxes) {
    const c = otpContainerOf(b);
    if (c) otpClusters.set(c, [...(otpClusters.get(c) ?? []), b]);
  }
  for (const [container, boxes] of otpClusters) {
    if (boxes.length < 3) continue;
    boxes.forEach((b) => claimed.add(b));
    const name = proximityLabel(container) || sectionOf(container) || accName(boxes[0]!) || 'code';
    out.push({
      tag: 'div', role: 'group', accessibleName: name, composite: 'otp-group',
      section: sectionOf(container) || undefined, locator: locatorFor(name, 'group'), evidence: { ariaLabel: name },
    });
  }

  // --- 1d. drag-and-drop file dropzones — recognised by their own visible
  //         wording, not a tag/attribute. Only when there's no real
  //         <input type=file> already inside it. ---
  const DROPZONE_HINT = /drag\s*(and|&|'n')?\s*drop|drop\s+(your\s+)?files?\s+here/i;
  for (const el of Array.from(root.querySelectorAll('div, section, [class*="dropzone" i], [class*="drop-zone" i]'))) {
    if (!visible(el) || claimed.has(el)) continue;
    const text = clean(el.textContent);
    if (text.length === 0 || text.length > 120 || !DROPZONE_HINT.test(text)) continue;
    if (el.querySelector('input[type="file"]')) continue;
    claimed.add(el);
    const name = accName(el) || text;
    out.push({
      tag: 'div', accessibleName: name, dropzoneHint: true,
      section: sectionOf(el) || undefined, locator: locatorFor(name, 'group'), evidence: { ariaLabel: name },
    });
  }

  // --- 2. standard field controls (bare action buttons excluded) ---
  const SELECTOR =
    'input, textarea, select, [role="combobox"], [role="checkbox"], [role="radio"], [role="switch"], [role="spinbutton"], [role="textbox"], button[aria-haspopup], button[role="combobox"], [contenteditable="true"], [aria-pressed], canvas';
  // input[type=submit/button/reset/image/hidden] are buttons or non-interactive
  // plumbing, never a fillable field — the bare `input` in SELECTOR above
  // would otherwise sweep them in.
  const NON_FIELD_INPUT_TYPES = new Set(['submit', 'button', 'reset', 'image', 'hidden']);
  const seen = new Set<Element>();
  for (const el of Array.from(root.querySelectorAll(SELECTOR))) {
    if (seen.has(el) || claimed.has(el) || !visible(el)) continue;
    // A Radix-style (and similar headless-UI-kit) checkbox/radio renders a
    // real, VISIBLE styled control (already captured on its own by this same
    // sweep) plus a native "bubble" input kept only to sync hidden form
    // state, explicitly marked aria-hidden="true" by the library itself. It
    // still has a layout box (opacity:0, not display:none), so visible()
    // alone lets it through; with no real <label> it falls back to
    // proximity/section fusion and comes out as a phantom field (e.g. "Phone
    // Numbers Phone") whose locator can never resolve at fill time.
    if (el.getAttribute('aria-hidden') === 'true') continue;
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' && NON_FIELD_INPUT_TYPES.has((el.getAttribute('type') || '').toLowerCase())) continue;
    seen.add(el);
    const role = el.getAttribute('role') ?? undefined;
    const placeholder = el.getAttribute('placeholder') ?? undefined;
    // A generic accessible name ("Dropdown", "Select"…) doesn't identify the
    // field — prefer the section/proximity label (e.g. the Country-of-Origin
    // combobox is aria-labelled "Dropdown"; its real label is the section).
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
      // Never capture a credential field's live value — see isCredentialField above.
      value: isCredentialField(el) || input.value == null || input.value === '' ? undefined : String(input.value),
      options: optionsOf(el),
      multiple: (el as HTMLSelectElement).multiple === true || undefined,
      ariaHasPopup: el.getAttribute('aria-haspopup') ?? undefined,
      ariaExpanded: el.getAttribute('aria-expanded') === 'true' ? true : undefined,
      ariaAutocomplete: el.getAttribute('aria-autocomplete') ?? undefined,
      listboxId: el.getAttribute('aria-controls') || el.getAttribute('aria-owns') || undefined,
      contentEditable: el.getAttribute('contenteditable') === 'true' || undefined,
      ariaPressed: el.hasAttribute('aria-pressed') || undefined,
      tokenTrayContainer: (tag === 'input' || role === 'combobox') && tokenTrayOf(el) ? true : undefined,
      section: sectionOf(el) || undefined,
      // Raw locator signals (F1/F3) — fused into the chain in Node.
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

// The form's submit button name and heading — for assembling the draft's
// `submit` locator and `readySelector`. Kept separate from controls (submit is
// an action, not a field). Pure, same testability contract as
// captureRawControlsInPage above.
export function captureFormMetaInPage(): { submitName: string; heading: string } {
  const clean = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
  const textOf = (el: Element | null): string => clean(el?.textContent);
  const visible = (el: Element): boolean => el.getClientRects().length > 0;
  const buttonTextOf = (el: Element | null): string => {
    if (!el) return '';
    const aria = clean(el.getAttribute('aria-label'));
    if (aria) return aria;
    if (el.tagName.toLowerCase() === 'input') return clean(el.getAttribute('value'));
    return textOf(el);
  };
  const BUTTON_SELECTOR = 'button, input[type="submit"], input[type="button"], [role="button"]';
  const SUBMIT_RE = /^(save|submit|create|book|confirm|update|place|send)\b/i;
  const openDialogs = Array.from(document.querySelectorAll('[role="dialog"]')).filter(visible);
  let root: Element = openDialogs[openDialogs.length - 1] ?? document.body;
  const submit = Array.from(root.querySelectorAll(BUTTON_SELECTOR)).find((b) => visible(b) && SUBMIT_RE.test(buttonTextOf(b)));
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

// The raw (pre-locator-chain) shape detectRepeatGroupsInPage returns —
// buildLocatorChain isn't reachable inside page.evaluate/jsdom-free code, so
// the Node-side wrapper (extractRepeatGroups) fills locator/locatorFallbacks
// in afterward. Exported so extract.test.ts can assert on the raw shape
// directly, before that Node-side step runs.
export interface RawRepeatGroupField {
  tag: string;
  type?: string;
  role?: string;
  accessibleName: string;
  placeholder?: string;
  options?: string[];
  multiple?: boolean;
  ariaHasPopup?: string;
  ariaAutocomplete?: string;
  listboxId?: string;
  contentEditable?: boolean;
  ariaPressed?: boolean;
}
export interface RawRepeatGroup {
  rowLocator: string;
  rowCount: number;
  groupName: string;
  fields: RawRepeatGroupField[];
}

// Detect every repeated-row group on the CURRENT page and build a row-relative
// field template for each — the RepeatGroup shape (recipe.ts), minus
// `locator`/`locatorFallbacks` (built on the Node side, see extractRepeatGroups
// below) and `id`/`bindsToArray` (only exist once shared/coverage.ts's
// assembleRepeatGroups maps a record column onto each field). Mirrors
// extension/src/learn/capture.ts's detectRepeatGroups() exactly.
export function detectRepeatGroupsInPage(): RawRepeatGroup[] {
  const clean = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
  const textOf = (el: Element | null): string => clean(el?.textContent);
  const visible = (el: Element): boolean => el.getClientRects().length > 0;
  const BUTTON_SELECTOR = 'button, input[type="submit"], input[type="button"], [role="button"]';
  const SUBMIT_RE = /^(save|submit|create|book|confirm|update|place|send)\b/i;
  const buttonTextOf = (el: Element | null): string => {
    if (!el) return '';
    const aria = clean(el.getAttribute('aria-label'));
    if (aria) return aria;
    if (el.tagName.toLowerCase() === 'input') return clean(el.getAttribute('value'));
    return textOf(el);
  };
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
    const heads = Array.from(document.querySelectorAll('h1,h2,h3,[role="heading"]')).filter(visible);
    let best = '';
    for (const h of heads) if (h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) best = textOf(h);
    return best;
  };
  const tableHeaderOf = (el: Element): string => {
    const cell = el.closest('td, th');
    const table = el.closest('table');
    if (!cell || !table || !cell.parentElement) return '';
    const idx = Array.from(cell.parentElement.children).indexOf(cell);
    const headRow = table.querySelector('thead tr') ?? table.querySelector('tr');
    const th = headRow?.children[idx];
    return th ? textOf(th) : '';
  };

  const submit = Array.from(document.querySelectorAll(BUTTON_SELECTOR)).find((b) => visible(b) && SUBMIT_RE.test(buttonTextOf(b)));
  const openDialogs = Array.from(document.querySelectorAll('[role="dialog"]')).filter(visible);
  let root: Element = openDialogs[openDialogs.length - 1] ?? document.body;
  if (root === document.body && submit) {
    let a: Element | null = submit.parentElement;
    while (a && a !== document.body) {
      if (a.querySelector('h1,h2,h3,[role="heading"]')) { root = a; break; }
      a = a.parentElement;
    }
  }

  const ROW_FIELD_SELECTOR = 'input, select, textarea, [role="combobox"], [role="checkbox"], [role="radio"]';
  const rowShape = (row: Element): string =>
    Array.from(row.querySelectorAll(ROW_FIELD_SELECTOR))
      .filter(visible)
      .map((c) => `${c.tagName.toLowerCase()}:${(c.getAttribute('type') || '').toLowerCase()}`)
      .join('|');
  const clusterByShape = (rows: Element[]): Element[][] => {
    const byParent = new Map<Element, Element[]>();
    for (const row of rows) {
      const p = row.parentElement;
      if (!p) continue;
      byParent.set(p, [...(byParent.get(p) ?? []), row]);
    }
    const clusters: Element[][] = [];
    for (const group of byParent.values()) {
      if (group.length < 2) continue;
      const byShape = new Map<string, Element[]>();
      for (const row of group) {
        const shape = rowShape(row);
        if (!shape) continue;
        byShape.set(shape, [...(byShape.get(shape) ?? []), row]);
      }
      let majority: Element[] = [];
      for (const g of byShape.values()) if (g.length > majority.length) majority = g;
      if (majority.length >= 2) clusters.push(majority);
    }
    return clusters;
  };
  // A selector describing ONE element by its strongest unique anchor: #id,
  // else a non-generic class token, else its bare tag.
  const GENERIC_CLASS = /^(flex|grid|col|row|w-|h-|p-|m-|gap-|text-|bg-|border|rounded|items-|justify-)/;
  const elementSelector = (el: Element): string => {
    const id = (el as HTMLElement).id;
    if (id && /^[A-Za-z_][\w-]*$/.test(id)) return `#${id}`;
    const cls = (el.getAttribute('class') || '').split(/\s+/).find((c) => c.length >= 3 && !GENERIC_CLASS.test(c));
    if (cls) return `${el.tagName.toLowerCase()}.${CSS.escape(cls)}`;
    return el.tagName.toLowerCase();
  };
  const rowSelectorFor = (rows: Element[]): string => {
    const tag = rows[0]!.tagName.toLowerCase();
    const classSets = rows.map((r) => new Set((r.getAttribute('class') || '').split(/\s+/).filter(Boolean)));
    const shared = classSets.length > 0 ? [...classSets[0]!].filter((c) => classSets.every((s) => s.has(c))) : [];
    const distinguishing = shared.find((c) => c.length >= 3 && !GENERIC_CLASS.test(c));
    return distinguishing ? `${tag}.${CSS.escape(distinguishing)}` : tag;
  };
  const rowContainerLocator = (rows: Element[]): string => {
    const rowSelector = rowSelectorFor(rows);
    const parent = rows[0]!.parentElement;
    if (!parent) return `css:${rowSelector}`;
    const parentSelector = elementSelector(parent);
    if (parentSelector !== parent.tagName.toLowerCase()) return `css:${parentSelector} > ${rowSelector}`;
    const grand = parent.parentElement;
    if (grand) {
      const grandSelector = elementSelector(grand);
      if (grandSelector !== grand.tagName.toLowerCase()) return `css:${grandSelector} ${parent.tagName.toLowerCase()} > ${rowSelector}`;
    }
    return `css:${parentSelector} > ${rowSelector}`;
  };
  const findRepeatRowClusters = (): { rows: Element[]; rowLocator: string }[] => {
    const claimedRows = new Set<Element>();
    const clusters: { rows: Element[]; rowLocator: string }[] = [];
    const consider = (rows: Element[]): void => {
      const fresh = rows.filter((r) => !claimedRows.has(r) && visible(r));
      for (const group of clusterByShape(fresh)) {
        group.forEach((r) => claimedRows.add(r));
        clusters.push({ rows: group, rowLocator: rowContainerLocator(group) });
      }
    };
    for (const table of Array.from(root.querySelectorAll('table'))) {
      const body = Array.from(table.querySelectorAll('tbody tr'));
      consider(body.length > 0 ? body : Array.from(table.querySelectorAll('tr')));
    }
    consider(Array.from(root.querySelectorAll('[role="row"]')));
    consider(Array.from(root.querySelectorAll('[data-row-index], [data-row-id], [data-testid*="row" i]')));
    return clusters;
  };

  const groups: RawRepeatGroup[] = [];
  for (const cluster of findRepeatRowClusters()) {
    const template = cluster.rows[0]!;
    const fields: RawRepeatGroupField[] = [];
    const usedNames = new Set<string>();
    for (const el of Array.from(template.querySelectorAll(ROW_FIELD_SELECTOR)).filter(visible)) {
      const tag = el.tagName.toLowerCase();
      const type = el.getAttribute('type') ?? undefined;
      const role = el.getAttribute('role') ?? undefined;
      const placeholder = el.getAttribute('placeholder') ?? undefined;
      const name = tableHeaderOf(el) || proximityLabel(el) || placeholder || '';
      if (!name || usedNames.has(name)) continue;
      usedNames.add(name);
      fields.push({
        tag, type, role, accessibleName: name, placeholder,
        options: el.tagName.toLowerCase() === 'select' ? Array.from((el as HTMLSelectElement).options).map((o) => clean(o.text)).filter(Boolean) : undefined,
        multiple: (el as HTMLSelectElement).multiple === true || undefined,
        ariaHasPopup: el.getAttribute('aria-haspopup') ?? undefined,
        ariaAutocomplete: el.getAttribute('aria-autocomplete') ?? undefined,
        listboxId: el.getAttribute('aria-controls') || el.getAttribute('aria-owns') || undefined,
        contentEditable: el.getAttribute('contenteditable') === 'true' || undefined,
        ariaPressed: el.hasAttribute('aria-pressed') || undefined,
      });
    }
    if (fields.length === 0) continue;
    const groupName = sectionOf(template) || proximityLabel(cluster.rows[0]!.parentElement ?? template) || 'line-items';
    groups.push({ rowLocator: cluster.rowLocator, rowCount: cluster.rows.length, groupName, fields });
  }
  return groups;
}

export async function extractRawControls(page: Page): Promise<RawControl[]> {
  // tsx/esbuild wraps named inner functions with a `__name` helper not shipped to
  // the page — define a no-op so the evaluated extractor resolves it.
  await page.evaluate('globalThis.__name = globalThis.__name || function (f) { return f; };');
  const raw = await page.evaluate(captureRawControlsInPage);

  // Fuse each control's multi-source evidence into one confidence-ranked semantic
  // name, then disambiguate duplicates (name-resolver.ts). `accessibleName` gets
  // the (possibly enriched/disambiguated) semantic name for LLM binding; the
  // locator uses the base name only when it comes from an on-page label source
  // (so getByLabel stays resolvable at run time).
  const controls = raw as RawControl[];
  const ONPAGE = new Set(['aria-label', 'aria-labelledby', 'label[for]', 'wrapping-label', 'proximity', 'section', 'own-text', 'table-header']);
  const evList = controls.map((c) => (c.evidence ?? {}) as NameEvidence);
  const base = evList.map((ev) => resolveName(ev));
  const named = disambiguate(evList.map((ev, i) => ({ ev, resolved: base[i]! })));
  controls.forEach((c, i) => {
    if (named[i]!.name) c.accessibleName = named[i]!.name;
    // Composites (button-groups/tiles) keep their in-page group locator — they are
    // driven by select-by-click with group scoping, not a single-element chain.
    if (c.composite) {
      c.locatorFallbacks = [];
      delete c.evidence;
      return;
    }
    const b = base[i]!;
    // F1: build the ordered locator ladder from the control's own signals, rather
    // than the old primary-only rule (which fell through to `getByRole:input`).
    const chain = buildLocatorChain({
      tag: c.tag,
      type: c.type,
      role: c.role,
      name: b.name || undefined,
      nameOnPage: Boolean(b.name) && ONPAGE.has(b.source),
      placeholder: c.placeholder,
      domId: c.domId,
      nameAttr: c.nameAttr,
      dataField: c.dataField,
      containerClass: c.containerClass,
    });
    c.locator = chain.primary;
    c.locatorFallbacks = chain.fallbacks;
    delete c.evidence;
  });
  disambiguateDuplicateLocators(controls); // repeated fields → positional locators
  return controls;
}

// The form's submit button name and heading — for assembling the draft's
// `submit` locator and `readySelector`. Kept separate from controls (submit is an
// action, not a field).
export async function extractFormMeta(page: Page): Promise<{ submitName: string; heading: string }> {
  await page.evaluate('globalThis.__name = globalThis.__name || function (f) { return f; };');
  return page.evaluate(captureFormMetaInPage);
}

// A repeated-row structure (SAP-style line items: Qty/Description/HS Code
// repeated once per row) recognised as a RepeatGroup candidate — row-relative
// locators re-resolved live on every replay — instead of a flat, brittle
// `getByLabelNth:<label>|<k>` per field (the wrong-row-corruption bug; see
// shared/recipe.ts's "Repeat groups" section). Mirrors
// extension/src/learn/capture.ts's detectRepeatGroups() exactly; kept as a
// SEPARATE exported call (not folded into extractRawControls) for the same
// reason the extension keeps it a separate bridge message — the orchestrator
// calls it once, after capture/exploration settles, not on every probe.
export interface ExtractedRepeatGroup {
  rowLocator: string;
  rowCount: number;
  groupName: string;
  fields: RawControl[];
}

export async function extractRepeatGroups(page: Page): Promise<ExtractedRepeatGroup[]> {
  await page.evaluate('globalThis.__name = globalThis.__name || function (f) { return f; };');
  const raw = await page.evaluate(detectRepeatGroupsInPage);

  // buildLocatorChain runs on the Node side (page.evaluate can't reach it) —
  // mirrors detectRepeatGroups's per-field chain build exactly.
  return raw.map((g) => ({
    rowLocator: g.rowLocator,
    rowCount: g.rowCount,
    groupName: g.groupName,
    fields: g.fields.map((f): RawControl => {
      const chain = buildLocatorChain({
        tag: f.tag,
        type: f.type,
        role: f.role,
        name: f.accessibleName,
        nameOnPage: true,
        placeholder: f.placeholder,
      });
      return { ...f, locator: chain.primary, locatorFallbacks: chain.fallbacks };
    }),
  }));
}
