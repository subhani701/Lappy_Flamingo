// In-page design-time CAPTURE (§4.1 step 2) — the DOM-facing half of the learner,
// run inside the content script. These are the routines the CDP runner executed via
// Playwright `page.evaluate` (runner/src/extract.ts, explore.ts, probe-widget.ts);
// in the extension they run directly in the page, so the SAME structural capture
// ships to operators with no debug port (the doc's §9.1 vehicle, now owning §9.2's
// design-time job too).
//
// Everything here is pure DOM + the shared, deterministic name/locator fusion —
// no chrome APIs, no network. The background orchestrator drives it over messages.

import type { RawControl } from '../../../shared/form-model.js';
import { resolveName, disambiguate, type NameEvidence } from '../../../shared/name-resolver.js';
import { buildLocatorChain, disambiguateDuplicateLocators } from '../../../shared/locator-ladder.js';
import type { WidgetObservation } from '../../../shared/widget-contract.js';
import { deepQuerySelector, deepQuerySelectorAll } from '../runtime/dom/deep-query.js';
import { structuralSafety, ACTION_WORDS, DESTRUCTIVE_WORDS, SUBMIT_WORDS, type ButtonSafetySignals, type ExcludedButton } from '../../../shared/button-safety.js';

export interface Trigger {
  kind: 'add-row' | 'toggle';
  label: string;
  ariaLabel?: string;
  locator?: string; // a stable replay locator computed in-page (id / aria / class / role+text)
}

// Everything discoverTriggers() found, split into what's safe to probe and
// what was excluded (with why) — never a silent drop, so the operator/reviewer
// can see exactly which buttons were skipped and why.
export interface TriggerDiscovery {
  triggers: Trigger[];
  excluded: ExcludedButton[];
}

// The structural signals a live DOM button carries, for structuralSafety().
// Deliberately reads the `type` ATTRIBUTE via getAttribute, never the live
// `.type` IDL property — HTMLButtonElement.type normalizes a missing
// attribute to "submit" per spec, which would erase exactly the distinction
// (explicitly typed vs. defaulted) isDefaultFormSubmit() needs to draw.
function safetySignalsOf(el: Element): ButtonSafetySignals {
  return {
    text: textOf(el),
    ariaLabel: el.getAttribute('aria-label') ?? undefined,
    className: el.getAttribute('class') ?? undefined,
    tagName: el.tagName.toLowerCase(),
    type: el.getAttribute('type')?.toLowerCase() || undefined,
    inForm: el.closest('form') !== null,
    hasPopupOrExpanded: el.hasAttribute('aria-haspopup') || el.getAttribute('aria-expanded') !== null,
  };
}

const clean = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
const textOf = (el: Element | null): string => clean(el?.textContent);
const visible = (el: Element): boolean => el.getClientRects().length > 0;

// A button-like element's visible name — `<button>`'s own text, OR (per the
// WHATWG spec) an `<input type="submit"|"button"|"reset">`'s VALUE attribute,
// which is what the browser actually renders as its label; textContent is
// always empty on a void <input> element. aria-label wins over either when
// present, matching how every other accessible-name computation in this file
// treats it as the strongest signal.
const buttonTextOf = (el: Element | null): string => {
  if (!el) return '';
  const aria = clean(el.getAttribute('aria-label'));
  if (aria) return aria;
  if (el.tagName.toLowerCase() === 'input') return clean(el.getAttribute('value'));
  return textOf(el);
};

// A field this codebase must never persist the live value of. Checks the
// CURRENT type attribute AND the WHATWG autocomplete token — a "show
// password" toggle changes the former but not the latter, so relying on type
// alone leaves a TOCTOU-shaped gap right at the moment a user reveals their
// password.
const CREDENTIAL_AUTOCOMPLETE = new Set(['current-password', 'new-password']);
export function isCredentialField(el: Element): boolean {
  if ((el.getAttribute('type') || '').toLowerCase() === 'password') return true;
  return CREDENTIAL_AUTOCOMPLETE.has((el.getAttribute('autocomplete') || '').toLowerCase());
}

// The lowest element that contains every one of `elements` — used to find a
// native radio-group's shared container so its overall name can be derived
// the same way (proximityLabel/sectionOf) as every other composite group's.
function commonAncestor(elements: Element[]): Element | null {
  if (elements.length === 0) return null;
  let node: Element | null = elements[0]!;
  while (node) {
    if (elements.every((e) => node!.contains(e))) return node;
    node = node.parentElement;
  }
  return null;
}

// A native radio's visible option text — the WHATWG-standard label
// association (`label[for=id]`, or wrapped inside a `<label>`), falling back
// to adjacent text for a page that associates a label only by proximity (no
// `for`, no wrapping). Deliberately duplicated rather than shared with
// runtime/widgets/segmented/option-match.ts's near-identical radioLabelText
// — design-time and run-time layers intentionally don't share DOM helpers in
// this codebase (see otp-group.ts's own comment on the same tradeoff), so a
// change to one's behavior/tests can never silently affect the other.
function radioOptionLabel(el: HTMLInputElement): string {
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
}

// Hoisted to module scope (originally local to captureRawControls()) so
// detectRepeatGroups() below can reuse the same naming heuristics — both are
// fully self-contained, no closure over captureRawControls's own state.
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

// A control's table COLUMN header — the strongest name signal for a repeated
// row's field ("Qty", "Description", "HS Code"), and also used by
// evidenceFor() below for ordinary table-cell fields.
const tableHeaderOf = (el: Element): string => {
  const cell = el.closest('td, th');
  const table = el.closest('table');
  if (!cell || !table || !cell.parentElement) return '';
  const idx = Array.from(cell.parentElement.children).indexOf(cell);
  const headRow = table.querySelector('thead tr') ?? table.querySelector('tr');
  const th = headRow?.children[idx];
  return th ? textOf(th) : '';
};

// Every element the ARIA-in-HTML mapping gives an implicit role of "button" —
// a real <button>, a native input[type=submit/button] (still common on plain
// HTML forms, and already how the RUNTIME resolves a button locator — see
// runtime/locator/by-role.ts's identical ROLE_SELECTORS.button), or an
// explicit role="button". Capture-time submit-button detection must match
// this same set, or a form whose Save control is an <input> (not a <button>)
// gets no submitName/formRoot anchor at all even though replay would have
// resolved it fine.
const BUTTON_SELECTOR = 'button, input[type="submit"], input[type="button"], [role="button"]';

// The form root — an OPEN modal dialog wins (the form is a modal over a background
// list page; capturing the whole document grabs the background's fields). Otherwise
// the ancestor of the primary action button that also holds the form heading.
function formRoot(): Element {
  const submit = deepQuerySelectorAll(document, BUTTON_SELECTOR).find((b) => visible(b) && SUBMIT_WORDS.test(buttonTextOf(b)));
  const openDialogs = deepQuerySelectorAll(document, '[role="dialog"]').filter(visible);
  let root: Element = openDialogs[openDialogs.length - 1] ?? document.body;
  if (root === document.body && submit) {
    let a: Element | null = submit.parentElement;
    while (a && a !== document.body) {
      if (deepQuerySelector(a, 'h1,h2,h3,[role="heading"]')) {
        root = a;
        break;
      }
      a = a.parentElement;
    }
  }
  return root;
}

// --- repeat-group detection (RepeatGroup, shared/recipe.ts) -----------------
//
// Recognises a repeated-row structure (SAP-style line items: Qty/Description/
// HS Code repeated once per row) so it becomes a RepeatGroup — row-relative
// locators re-resolved live on every replay — instead of a flat, brittle
// `getByLabelNth:<label>|<k>` per field (the wrong-row-corruption bug; see
// recipe.ts's "Repeat groups" section for the full rationale).
//
// Same "cluster candidates sharing an enclosing container" shape as the
// button-group / tile-group / otp-group clustering above, generalized one
// level up: the candidates here are ROW CONTAINERS (each holding several
// DIFFERENT fields), not leaf controls sharing one role.
//
// Anchored on three structural signals, checked in order — <tr>, [role="row"],
// and a data-row-* / data-testid*="row" attribute. A fourth, looser signal
// (same-shape sibling <div>s with no anchor attribute at all — generalizing
// groupOf's bounded sibling-input scan to unbounded rows of mixed fields) is
// deliberately NOT attempted: false-positive stakes are much higher for a
// whole ROW than for a leaf control (a wrong RepeatGroup silently misfiles a
// value into a phantom array, whereas a wrong button-group is merely inert),
// so this is left as a documented roadmap item rather than a risky guess.
const ROW_FIELD_SELECTOR = 'input, select, textarea, [role="combobox"], [role="checkbox"], [role="radio"]';

interface RowCluster {
  rows: Element[]; // every row in this cluster, in document order
  rowLocator: string; // a css: locator matching every one of them, live
}

// A selector describing ONE element by its strongest unique anchor: #id, else
// a non-generic class token, else its bare tag. Used for the row cluster's
// shared ANCESTOR (exactly one per cluster, so an id is a safe, precise
// anchor there) — never for the rows themselves, see rowSelectorFor below.
const GENERIC_CLASS = /^(flex|grid|col|row|w-|h-|p-|m-|gap-|text-|bg-|border|rounded|items-|justify-)/;
function elementSelector(el: Element): string {
  const id = (el as HTMLElement).id;
  if (id && /^[A-Za-z_][\w-]*$/.test(id)) return `#${id}`;
  const cls = (el.getAttribute('class') || '').split(/\s+/).find((c) => c.length >= 3 && !GENERIC_CLASS.test(c));
  if (cls) return `${el.tagName.toLowerCase()}.${CSS.escape(cls)}`;
  return el.tagName.toLowerCase();
}

// The rows' OWN selector must describe every row IDENTICALLY, so it can never
// use an id (by definition unique to one row) — only the shared tag, plus any
// class token every row in the cluster carries in common.
function rowSelectorFor(rows: Element[]): string {
  const tag = rows[0]!.tagName.toLowerCase();
  const classSets = rows.map((r) => new Set((r.getAttribute('class') || '').split(/\s+/).filter(Boolean)));
  const shared = classSets.length > 0 ? [...classSets[0]!].filter((c) => classSets.every((s) => s.has(c))) : [];
  const distinguishing = shared.find((c) => c.length >= 3 && !GENERIC_CLASS.test(c));
  return distinguishing ? `${tag}.${CSS.escape(distinguishing)}` : tag;
}

// A css: locator matching every CURRENT row — built from the rows' shared
// ancestry, never a per-row index (the entire point: rowLocator must resolve
// every live row afresh on every replay, immune to insertion/deletion).
function rowContainerLocator(rows: Element[]): string {
  const rowSelector = rowSelectorFor(rows);
  const parent = rows[0]!.parentElement;
  if (!parent) return `css:${rowSelector}`;
  const parentSelector = elementSelector(parent);
  if (parentSelector !== parent.tagName.toLowerCase()) return `css:${parentSelector} > ${rowSelector}`;
  // The immediate parent (often a bare <tbody>) carries nothing distinguishing
  // of its own — try one level further up (typically the <table>, which
  // usually does carry an id/class).
  const grand = parent.parentElement;
  if (grand) {
    const grandSelector = elementSelector(grand);
    if (grandSelector !== grand.tagName.toLowerCase()) return `css:${grandSelector} ${parent.tagName.toLowerCase()} > ${rowSelector}`;
  }
  return `css:${parentSelector} > ${rowSelector}`;
}

// Every field-control's tag+type, in document order — the row "shape". Two
// rows belong to the same template only if their shapes match EXACTLY; a
// ragged last row (e.g. a totals row with fewer/different controls) is
// excluded by majority-shape voting below, never force-fit into the template.
function rowShape(row: Element): string {
  return deepQuerySelectorAll(row, ROW_FIELD_SELECTOR)
    .filter(visible)
    .map((c) => `${c.tagName.toLowerCase()}:${(c.getAttribute('type') || '').toLowerCase()}`)
    .join('|');
}

// Cluster candidate row containers by common parent, keep only clusters of
// >=2 SAME-SHAPE rows (majority vote — a ragged outlier row is simply left
// out, not merged in and not force-matched).
function clusterByShape(rows: Element[]): Element[][] {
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
      if (!shape) continue; // a row with no field controls at all is not a template row
      byShape.set(shape, [...(byShape.get(shape) ?? []), row]);
    }
    let majority: Element[] = [];
    for (const g of byShape.values()) if (g.length > majority.length) majority = g;
    if (majority.length >= 2) clusters.push(majority);
  }
  return clusters;
}

// Every qualifying repeated-row cluster found under `root`, across all three
// anchor signals. A row already claimed by an earlier (more specific) anchor
// pass is never reconsidered by a later, looser one.
function findRepeatRowClusters(root: Element): RowCluster[] {
  const claimedRows = new Set<Element>();
  const clusters: RowCluster[] = [];

  const consider = (rows: Element[]): void => {
    const fresh = rows.filter((r) => !claimedRows.has(r) && visible(r));
    for (const group of clusterByShape(fresh)) {
      group.forEach((r) => claimedRows.add(r));
      clusters.push({ rows: group, rowLocator: rowContainerLocator(group) });
    }
  };

  // Anchor 1: <tr> rows, one candidate set per <table>.
  for (const table of deepQuerySelectorAll(root, 'table')) {
    const body = deepQuerySelectorAll(table, 'tbody tr');
    consider(body.length > 0 ? body : deepQuerySelectorAll(table, 'tr'));
  }
  // Anchor 2: [role="row"] (ARIA grid patterns, not necessarily a <table>).
  consider(deepQuerySelectorAll(root, '[role="row"]'));
  // Anchor 3: an explicit data-row-* / data-testid*="row" attribute.
  consider(deepQuerySelectorAll(root, '[data-row-index], [data-row-id], [data-testid*="row" i]'));

  return clusters;
}

export interface DetectedRepeatGroup {
  rowLocator: string; // matches every CURRENT row container, live
  rowCount: number; // rows found at learn time — a confirmation signal only, never a replay-time cap
  groupName: string; // best-effort name for the array binding (nearest heading/section, or a generic fallback)
  // Full RawControls (row-relative locator/locatorFallbacks already computed)
  // so shared/coverage.ts's assembleRepeatGroups can run them through the
  // SAME classifyControl() flat steps use — the model/heuristics never decide
  // interaction twice, once for flat fields and differently for row fields.
  fields: RawControl[];
}

// Detect every repeated-row group under `root` and build a row-relative
// locator template for each — the RepeatGroup shape (recipe.ts), minus the
// parts (`id`, `bindsToArray`) that only exist once a CSV/AI binding maps a
// record column onto each field (shared/coverage.ts's assembleRepeatGroups).
export function detectRepeatGroups(root: Element = formRoot()): DetectedRepeatGroup[] {
  const groups: DetectedRepeatGroup[] = [];
  for (const cluster of findRepeatRowClusters(root)) {
    const template = cluster.rows[0]!;
    const fields: RawControl[] = [];
    const usedNames = new Set<string>();
    for (const el of deepQuerySelectorAll(template, ROW_FIELD_SELECTOR).filter(visible)) {
      const tag = el.tagName.toLowerCase();
      const type = el.getAttribute('type') ?? undefined;
      const role = el.getAttribute('role') ?? undefined;
      const placeholder = el.getAttribute('placeholder') ?? undefined;
      // Table header ("Qty") is the strongest per-column signal a row
      // template has; proximity label / placeholder cover non-table markup.
      const name = tableHeaderOf(el) || proximityLabel(el) || placeholder || '';
      // No legitimate way to name (or disambiguate from an already-used name
      // in) this column — skip rather than guess and risk two fields sharing
      // one row-relative locator (which repeatGroupSchema would then reject
      // outright as a within-row duplicate).
      if (!name || usedNames.has(name)) continue;
      usedNames.add(name);
      const chain = buildLocatorChain({ tag, type, role, name, nameOnPage: true, placeholder });
      fields.push({
        tag,
        type,
        role,
        accessibleName: name,
        placeholder,
        options: el.tagName.toLowerCase() === 'select' ? Array.from((el as HTMLSelectElement).options).map((o) => clean(o.text)).filter(Boolean) : undefined,
        multiple: (el as HTMLSelectElement).multiple === true || undefined,
        ariaHasPopup: el.getAttribute('aria-haspopup') ?? undefined,
        ariaAutocomplete: el.getAttribute('aria-autocomplete') ?? undefined,
        listboxId: el.getAttribute('aria-controls') || el.getAttribute('aria-owns') || undefined,
        contentEditable: el.getAttribute('contenteditable') === 'true' || undefined,
        ariaPressed: el.hasAttribute('aria-pressed') || undefined,
        locator: chain.primary,
        locatorFallbacks: chain.fallbacks,
      });
    }
    if (fields.length === 0) continue; // every column was unnameable — nothing usable to template
    const groupName = sectionOf(template) || proximityLabel(cluster.rows[0]!.parentElement ?? template) || 'line-items';
    groups.push({ rowLocator: cluster.rowLocator, rowCount: cluster.rows.length, groupName, fields });
  }
  return groups;
}

// --- capture: the structured control set (ported from extract.ts) -----------

export function captureRawControls(): RawControl[] {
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

  const resolveRef = (ids: string | null): string =>
    !ids ? '' : ids.split(/\s+/).map((id) => textOf(document.getElementById(id))).filter(Boolean).join(' ');

  const legendOf = (el: Element): string => textOf(el.closest('fieldset')?.querySelector('legend') ?? null);

  const containerClassOf = (el: Element): string | undefined => {
    let a: Element | null = el.parentElement;
    for (let i = 0; i < 8 && a; i++) {
      const m = (a.getAttribute('class') || '').match(/popover-container-[\w]+/i);
      if (m) return m[0];
      a = a.parentElement;
    }
    return undefined;
  };

  // A persistent chip/token tray beside this input — the structural signal
  // for a tag-input multi-select with no native `.multiple` to check (see
  // RawControl.tokenTrayContainer's doc comment for the SAPUI5 sourcing).
  // Two conditions together, not `role="listbox"` alone: that role is ALSO
  // what a single-select combobox's OPEN OPTIONS POPUP carries, which would
  // otherwise false-positive any ordinary combobox whose dropdown happens to
  // be open at capture time. A tray widget's class additionally names itself
  // (sapMTokenizer, or any "token"-named wrapper a component library uses).
  const tokenTrayOf = (el: Element): boolean => {
    let a: Element | null = el.parentElement;
    for (let i = 0; i < 3 && a; i++) {
      const tray = deepQuerySelectorAll(a, '[role="listbox"]').find((t) => /token/i.test(t.getAttribute('class') || ''));
      if (tray) return true;
      a = a.parentElement;
    }
    return false;
  };

  const groupOf = (el: Element): NameEvidence['group'] => {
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
    // input[list="..."] — a NATIVE datalist-backed combobox (ARIA-in-HTML:
    // an implicit role of combobox, no ARIA attributes required at all). Its
    // suggestions are still worth capturing (e.g. for a future dry-run value
    // generator preferring a real option), even though — unlike this
    // codebase's custom-widget comboboxes — it needs no click-to-commit: the
    // datalist popup is native browser/OS chrome, not a DOM tree, so typing
    // alone already commits the value. See classifyControl's own comment for
    // why it is still classified 'text'/fill, not 'combobox'.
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

  const root = formRoot();
  const out: RawControl[] = [];
  const claimed = new Set<Element>();

  // 0. repeat groups (line-item tables) — claim every field control inside
  // every row of every detected cluster BEFORE any clustering pass below
  // runs. This must come FIRST, not just before the flat "standard field
  // controls" pass: a table/grid whose rows happen to look like 2-8
  // short-text, pointer-cursor cells is exactly the shape the tile-group
  // pass (1b) below clusters into a fake segmented option-group — and that
  // pass has no other way to know these rows are actually a repeating DATA
  // table, not a set of mutually-exclusive options (see the TIP SAP-systems
  // status table incident: 4 rows fused into colliding 2-option tile-groups).
  // The actual RepeatGroup shape is built separately by detectRepeatGroups()
  // — this pass only needs to know WHICH elements to exclude here.
  for (const cluster of findRepeatRowClusters(root)) {
    for (const row of cluster.rows) {
      claimed.add(row);
      for (const el of deepQuerySelectorAll(row, ROW_FIELD_SELECTOR)) claimed.add(el);
    }
  }

  // 1. button-groups: a run of >=3 short-named OPTION buttons (a segmented single-
  //    select like Incoterms / Mode). We must exclude things that only LOOK like
  //    options but aren't: action buttons, and — critically — DROPDOWN TRIGGERS. A
  //    trigger showing its current value ("DEV - development") clustered with a
  //    toggle and an action ("Validate Connection") produced a fake group that, when
  //    driven, opened a dropdown and occluded the whole form (see tip/add trace).
  const isTrigger = (b: Element): boolean =>
    b.hasAttribute('aria-haspopup') || b.getAttribute('aria-expanded') !== null || b.getAttribute('role') === 'combobox' || / - /.test(textOf(b));
  const optButtons = deepQuerySelectorAll(root, 'button').filter((b) => {
    if (!visible(b) || isTrigger(b) || claimed.has(b)) return false;
    // A translated "Save"/"Submit" won't match ACTION_WORDS, but a real
    // native submit/reset (or an untyped button inside a <form>, which
    // defaults to type=submit) is still excluded regardless of language —
    // clicking it as a "selectable option" would submit the form.
    if (!structuralSafety(safetySignalsOf(b)).safe) return false;
    const n = textOf(b);
    return Boolean(n) && n.length <= 20 && !ACTION_WORDS.test(n);
  });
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
    const active = btns.find(
      (b) => b.getAttribute('aria-pressed') === 'true' || b.getAttribute('aria-selected') === 'true' || /(^|\s)(active|selected)(\s|$)/.test(b.className),
    );
    const name = proximityLabel(container) || sectionOf(container) || 'options';
    out.push({
      tag: 'div', role: 'group', accessibleName: name, options, value: active ? textOf(active) : undefined,
      section: sectionOf(container) || undefined, composite: 'button-group', locator: locatorFor(name, 'group'), evidence: { ariaLabel: name },
    });
  }

  // 1b. tile-groups.
  const isTile = (e: Element): boolean => {
    const tag = e.tagName.toLowerCase();
    if (['input', 'select', 'textarea', 'button', 'label'].includes(tag)) return false;
    if (deepQuerySelector(e, 'input,select,textarea,button,[role="checkbox"],[role="radio"]')) return false;
    if (getComputedStyle(e as HTMLElement).cursor !== 'pointer') return false;
    const t = clean(e.textContent);
    return Boolean(t) && t.length <= 32;
  };
  for (const el of deepQuerySelectorAll(root, 'div, ul, [role="radiogroup"], [role="group"]')) {
    if (claimed.has(el)) continue; // a detected repeat-group row — not a tile-group candidate
    const kids = Array.from(el.children);
    if (kids.length < 2 || kids.length > 8) continue;
    const tiles = kids.filter((k) => isTile(k) && !claimed.has(k));
    if (tiles.length < 2 || tiles.length !== kids.length) continue;
    const options = tiles.map((t) => clean(t.textContent)).filter(Boolean);
    if (new Set(options).size < 2) continue;
    const active = tiles.find(
      (t) => /(^|[\s-])(primary|selected|active)([\s-]|$)/.test(t.className) || Boolean(deepQuerySelector(t, '[class*="primary"]:not([class*="muted"])')),
    );
    const name = proximityLabel(el) || sectionOf(el) || 'options';
    out.push({
      tag: 'div', role: 'group', accessibleName: name, options, value: active ? clean(active.textContent) : undefined,
      section: sectionOf(el) || undefined, composite: 'button-group', locator: locatorFor(name, 'group'), evidence: { ariaLabel: name },
    });
  }

  // 1b-2. native radio-groups: <input type="radio"> sharing a `name`
  // attribute is the REAL HTML mechanism for "one of N" — but unlike a
  // custom div/button tile, each option's own visible text lives in its
  // ASSOCIATED <label> (a radio is a void element with no textContent of its
  // own), so it falls straight through isTile()'s tag exclusion above and
  // needs its own pass. Collapsed into the SAME 'button-group' composite
  // shape as tiles/segmented buttons — functionally identical (one-of-N,
  // selected by clicking the matching option) — see
  // runtime/widgets/segmented/option-match.ts's radio support for the
  // replay-time half of this fix. Without this pass, each radio in a group
  // was previously captured as its OWN independent field (e.g. "Male" and
  // "Female" as two separate record columns instead of one "Gender" field).
  const radiosByName = new Map<string, HTMLInputElement[]>();
  for (const el of deepQuerySelectorAll(root, 'input[type="radio"]')) {
    if (!visible(el) || claimed.has(el) || el.getAttribute('aria-hidden') === 'true') continue; // Radix-style hidden bubble input — see the standard-controls sweep's comment below
    const name = (el as HTMLInputElement).name;
    if (!name) continue; // no shared-name group mechanism at all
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
    if (new Set(options).size < 2) continue; // could not name >=2 distinct options — not usable as a group
    const checked = radios.find((r) => r.checked);
    // Unlike a button-group's shared options container (itself the element
    // whose PRECEDING SIBLING holds the group label), each radio has its OWN
    // wrapping <label> — there is no single "options holder" element sitting
    // next to the label. The group's name instead sits as a sibling of the
    // FIRST option's own unit (its wrapping label, or the bare input if
    // unwrapped) — so proximityLabel is walked from there, not from the
    // outer common-ancestor container.
    const firstUnit = radios[0]!.closest('label') ?? radios[0]!;
    const name = proximityLabel(firstUnit) || proximityLabel(container) || sectionOf(container) || 'options';
    out.push({
      tag: 'div', role: 'group', accessibleName: name, options,
      value: checked ? radioOptionLabel(checked) : undefined,
      section: sectionOf(container) || undefined, composite: 'button-group', locator: locatorFor(name, 'group'), evidence: { ariaLabel: name },
    });
  }

  // 1c. otp-groups: a run of >=3 adjacent single-character <input>s (a 6-box
  // verification-code entry, the common "OTP"/split-code pattern) — one
  // logical value, split across N real DOM controls. Recognised the same way
  // as button-groups: cluster candidates sharing an enclosing container, not
  // by any one hardcoded selector, so it works regardless of the portal's own
  // class names. `maxlength="1"` is the load-bearing signal (an OTP box is
  // never usefully more than one character); `autocomplete="one-time-code"`
  // — when a portal bothers to set it — is even more direct evidence.
  const isOtpBox = (e: Element): boolean =>
    e instanceof HTMLInputElement &&
    !claimed.has(e) &&
    (e.getAttribute('maxlength') === '1' || e.autocomplete === 'one-time-code') &&
    ['text', 'tel', 'number', 'password', ''].includes((e.getAttribute('type') || '').toLowerCase());
  const otpBoxes = deepQuerySelectorAll(root, 'input').filter((e) => isOtpBox(e) && visible(e));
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

  // 1d. drag-and-drop file dropzones — recognised by their own visible
  // wording, not a tag/attribute (there is no standard markup for "this div
  // is a dropzone"). Only when there's no real <input type=file> already
  // inside it: that case is captured normally below and already has an
  // honest file-upload note — this pass is for the dropzone-ONLY pattern
  // (drag-only, no plain file-picker fallback).
  const DROPZONE_HINT = /drag\s*(and|&|'n')?\s*drop|drop\s+(your\s+)?files?\s+here/i;
  for (const el of deepQuerySelectorAll(root, 'div, section, [class*="dropzone" i], [class*="drop-zone" i]')) {
    if (!visible(el) || claimed.has(el)) continue;
    const text = clean(el.textContent);
    if (text.length === 0 || text.length > 120 || !DROPZONE_HINT.test(text)) continue;
    if (deepQuerySelector(el, 'input[type="file"]')) continue; // has a real picker — captured normally, not here
    claimed.add(el);
    const name = accName(el) || text;
    out.push({
      tag: 'div', accessibleName: name, dropzoneHint: true,
      section: sectionOf(el) || undefined, locator: locatorFor(name, 'group'), evidence: { ariaLabel: name },
    });
  }

  // 2. standard field controls.
  const SELECTOR =
    'input, textarea, select, [role="combobox"], [role="checkbox"], [role="radio"], [role="switch"], [role="spinbutton"], [role="textbox"], button[aria-haspopup], button[role="combobox"], [contenteditable="true"], [aria-pressed], canvas';
  // input[type=submit/button/reset/image/hidden] are buttons or non-interactive
  // plumbing, never a fillable field — the bare `input` in SELECTOR above
  // would otherwise sweep them in. submit/button/reset/image get the SAME
  // treatment as a nameless <button> (skipped outright, never a fake
  // "unknown" pending field); hidden is excluded explicitly rather than
  // relying only on the visible() check below, which depends entirely on the
  // browser's default `input[type=hidden]{display:none}` UA rule — a page
  // that overrides that rule would otherwise leak a hidden input into capture.
  const NON_FIELD_INPUT_TYPES = new Set(['submit', 'button', 'reset', 'image', 'hidden']);
  const seen = new Set<Element>();
  for (const el of deepQuerySelectorAll(root, SELECTOR)) {
    if (seen.has(el) || claimed.has(el) || !visible(el)) continue;
    // A Radix-style (and similar headless-UI-kit) checkbox/radio renders a
    // real, VISIBLE styled control (already captured correctly, on its own,
    // by this same sweep) PLUS a native "bubble" input kept only to sync
    // hidden form state — explicitly marked aria-hidden="true" by the
    // library itself. That bubble input still has a layout box (opacity:0 /
    // translateX(-100%), not display:none), so visible()'s getClientRects()
    // check alone lets it through; it has no real <label>, so it falls back
    // to proximity/section fusion and comes out as garbage like "Phone
    // Numbers Phone" — a phantom field whose getByLabel locator can never
    // resolve to anything at fill time. aria-hidden is the library's own
    // explicit signal that this element isn't meant to be operated on
    // directly, so trust it the same way a screen reader would.
    if (el.getAttribute('aria-hidden') === 'true') continue;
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
      // Never capture a credential field's live value — a proposal is
      // persisted to disk and reviewed by a human; a password sitting in the
      // DOM at capture time (autofill, a saved login) must never end up in
      // that file. Checked two ways, not just the CURRENT type attribute: a
      // "show password" toggle flips type from "password" to "text" at the
      // exact instant a user reveals it, which would otherwise slip a live
      // credential through a type==='password' check alone (a TOCTOU gap) —
      // the WHATWG autocomplete spec's "current-password"/"new-password"
      // tokens are deliberately left untouched by that same toggle, so they
      // catch exactly the case the type check misses.
      value: isCredentialField(el) || input.value == null || input.value === '' ? undefined : String(input.value),
      options: optionsOf(el),
      ariaHasPopup: el.getAttribute('aria-haspopup') ?? undefined,
      ariaExpanded: el.getAttribute('aria-expanded') === 'true' ? true : undefined,
      ariaAutocomplete: el.getAttribute('aria-autocomplete') ?? undefined,
      listboxId: el.getAttribute('aria-controls') || el.getAttribute('aria-owns') || undefined,
      contentEditable: el.getAttribute('contenteditable') === 'true' || undefined,
      ariaPressed: el.hasAttribute('aria-pressed') || undefined,
      tokenTrayContainer: (tag === 'input' || role === 'combobox') && tokenTrayOf(el) ? true : undefined,
      section: sectionOf(el) || undefined,
      domId: (el as HTMLElement).id || undefined,
      nameAttr: el.getAttribute('name') || undefined,
      dataField: el.closest('[data-field]')?.getAttribute('data-field') || undefined,
      containerClass: containerClassOf(el),
      locator: locatorFor(name, role ?? tag),
      evidence: evidenceFor(el),
    });
  }

  return fuseControls(out);
}

// Deterministic name + locator fusion (ported from extract.ts) — turns each
// control's multi-source evidence into one confidence-ranked semantic name and an
// ordered locator ladder. Pure; shared with the runner's fusion logic.
function fuseControls(controls: RawControl[]): RawControl[] {
  const ONPAGE = new Set(['aria-label', 'aria-labelledby', 'label[for]', 'wrapping-label', 'proximity', 'section', 'own-text', 'table-header']);
  const evList = controls.map((c) => (c.evidence ?? {}) as NameEvidence);
  const base = evList.map((ev) => resolveName(ev));
  const named = disambiguate(evList.map((ev, i) => ({ ev, resolved: base[i]! })));
  controls.forEach((c, i) => {
    if (named[i]!.name) c.accessibleName = named[i]!.name;
    if (c.composite) {
      c.locatorFallbacks = [];
      delete c.evidence;
      return;
    }
    const b = base[i]!;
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
  // Repeated fields share one on-page label → give each a positional locator so every
  // clone is uniquely addressable (else they collide and all but the first are lost).
  disambiguateDuplicateLocators(controls);
  return controls;
}

// --- form meta: submit name, heading, entry URL (ported from extract.ts) ----

export function captureFormMeta(): { submitName: string; heading: string; url: string } {
  const root = formRoot();
  const submit = deepQuerySelectorAll(root, BUTTON_SELECTOR).find((b) => visible(b) && SUBMIT_WORDS.test(buttonTextOf(b)));
  const heading = root.querySelector('h1,h2,h3,[role="heading"]');
  return {
    submitName: submit ? buttonTextOf(submit) : '',
    heading: heading ? textOf(heading) : '',
    url: location.href,
  };
}

// --- exploration trigger discovery (ported from explore.ts) -----------------

const TOGGLE = /hazard|perishable|oversized|temperature|dangerous/i;

// A stable, replayable locator for an arbitrary clickable element — used so the
// runtime can re-click a reveal trigger even when it isn't a labelled <button>.
// Priority: aria-label → id → data-testid/data-* → a distinctive class token →
// role+text. Returns '' when nothing stable exists (caller falls back).
function triggerLocator(el: Element): string {
  const aria = (el.getAttribute('aria-label') || '').trim();
  if (aria) return `css:[aria-label="${aria.replace(/"/g, '\\"')}"]`;
  const id = (el as HTMLElement).id;
  if (id && /^[A-Za-z_][\w-]*$/.test(id)) return `css:#${id}`;
  const testid = el.getAttribute('data-testid') || el.getAttribute('data-test') || el.getAttribute('data-qa');
  if (testid) return `css:[data-testid="${testid.replace(/"/g, '\\"')}"]`;
  const tag = el.tagName.toLowerCase();
  const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
  if (tag === 'button' && text && text.length <= 24 && !/^[+＋]$/.test(text)) return `getByRole:button[name="${text.replace(/"/g, '\\"')}"]`;
  // A distinctive class token (skip generic utilities), scoped to the tag.
  const cls = (el.getAttribute('class') || '').split(/\s+/).find((c) => /add|plus|create|new|icon-add|btn-add/i.test(c) && c.length >= 3);
  if (cls) return `css:${tag}[class*="${cls.replace(/"/g, '\\"')}"]`;
  return '';
}

// App-chrome an exploration probe must NEVER click: global nav, header, sidebar,
// menus, tabs. Clicking these navigates away and closes the form (the "Home" bug).
const CHROME_ANCESTOR = 'nav, header, aside, footer, [role="navigation"], [role="banner"], [role="menubar"], [role="tablist"], [class*="navbar" i], [class*="sidebar" i], [class*="topbar" i], [class*="header" i]';
function inAppChrome(el: Element): boolean {
  return el.closest(CHROME_ANCESTOR) !== null;
}

// Small, isolated action rows (≤3 sibling buttons sharing one parent) are the
// shape a JS-intercepted SPA submit/primary-action almost always takes — the
// LAST button of such a row is flagged as a soft, structural (not textual)
// safety signal. Purely positional, so it works regardless of the button's
// language.
function lastOfSmallButtonGroups(buttons: Element[]): Set<Element> {
  const byParent = new Map<Element, Element[]>();
  for (const b of buttons) {
    const p = b.parentElement;
    if (!p) continue;
    byParent.set(p, [...(byParent.get(p) ?? []), b]);
  }
  // A "row" implies more than one button — a lone button sitting alone in its
  // container (the overwhelmingly common case for an ordinary reveal-toggle
  // like "Show Advanced") is NOT the same shape as a Cancel/Save action row,
  // and must never be flagged by this heuristic alone.
  const out = new Set<Element>();
  for (const group of byParent.values()) {
    if (group.length < 2 || group.length > 3) continue;
    const last = group[group.length - 1];
    if (last) out.add(last);
  }
  return out;
}

export function discoverTriggers(): TriggerDiscovery {
  // Scope discovery to the FORM region (the open dialog, or the submit-anchored form
  // card) — NOT the whole page. On a non-modal page form the document contains the
  // app's top nav ("Home", menu items); probing those navigates away and closes the
  // form. formRoot() plus the app-chrome exclusion below keep probing inside the form.
  const root: Element = formRoot();
  const out: Trigger[] = [];
  const excluded: ExcludedButton[] = [];
  const seen = new Set<string>();
  const push = (kind: Trigger['kind'], label: string, el: Element, aria?: string): void => {
    const loc = triggerLocator(el);
    const dedupe = loc || label; // dedupe by element identity across ALL passes
    if (!label || seen.has(dedupe)) return;
    seen.add(dedupe);
    out.push({ kind, label, ...(aria ? { ariaLabel: aria } : {}), ...(loc ? { locator: loc } : {}) });
  };

  const clickable = (el: Element): boolean => {
    if (['button', 'a'].includes(el.tagName.toLowerCase())) return true;
    if (el.getAttribute('role') === 'button') return true;
    try {
      return getComputedStyle(el as HTMLElement).cursor === 'pointer';
    } catch {
      return false;
    }
  };

  // Broad scan: real buttons, role=button, links, and any clickable element that
  // reads as an "add / +" affordance. This catches icon-only "+" reveal controls
  // that aren't <button>s — the common "click + to show more fields" pattern.
  const candidates = deepQuerySelectorAll(root, 'button, a, [role="button"], [class*="add" i], [class*="plus" i], [aria-label]');
  for (const el of candidates) {
    if (!visible(el) || !clickable(el) || inAppChrome(el)) continue;
    const aria = (el.getAttribute('aria-label') || el.getAttribute('title') || '').trim();
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    const cls = el.getAttribute('class') || '';
    const isPlus = /^[+＋]$/.test(text) || (!text && /(plus|add|new)/i.test(aria)) || (!text && /icon-add|btn-add|add-btn|plus/i.test(cls));
    const isAddRow = /^(add|new|plus)[-\s]/i.test(aria) || /^\+?\s*add\b/i.test(text) || /^\+\s*\w/.test(text) || isPlus;
    if (isAddRow) {
      push('add-row', aria || (isPlus ? 'add' : text), el, aria || undefined);
      continue;
    }
    if (el.tagName.toLowerCase() === 'button' && text && text.length < 40 && TOGGLE.test(text)) {
      push('toggle', text, el);
    }
  }

  // GENERIC BUTTON PROBE — a custom button with an ordinary label ("Add Contact
  // Info", "Show Advanced", "More Details") can reveal fields without matching any
  // add/plus pattern. So also try EVERY safe, non-destructive clickable button.
  // Exploration applies each, diffs for new fields, then reverts — so a button that
  // reveals nothing is harmless. Destructive / navigational / submit-like buttons are
  // never probed (that would submit, delete, or leave the form).
  //
  // Two safety layers, checked in order (shared/button-safety.ts):
  //   1. STRUCTURAL — native type=submit/reset, an untyped <button> inside a
  //      <form> (defaults to submit), and the "last of a small action row"
  //      heuristic. Language-independent: a translated "Enviar"/"Отправить"
  //      is caught here even though DESTRUCTIVE_WORDS below can't see it.
  //   2. DESTRUCTIVE_WORDS — the legacy English word list, kept as a backstop
  //      for JS-intercepted SPA buttons with no native form/type signal at all.
  // A combobox-shaped trigger (role=combobox, or aria-autocomplete present)
  // ALSO carries aria-expanded, toggled open/closed — already captured
  // directly by the standard-fields SELECTOR sweep and, if genuinely
  // ARIA-less, discovered safely via F4c below. Re-probing it here would be
  // redundant at best; excluding it keeps this probe's aria-expanded
  // allowance scoped to what it's actually for — a plain accordion/
  // disclosure button ("Show Advanced", "Additional Information ▼") that
  // reveals a sibling panel, a different affordance from a dropdown.
  const isComboboxLike = (el: Element): boolean => el.getAttribute('role') === 'combobox' || el.hasAttribute('aria-autocomplete');
  const buttonCandidates = deepQuerySelectorAll(root, 'button, [role="button"]').filter(
    (el) =>
      visible(el) &&
      clickable(el) &&
      !inAppChrome(el) &&
      !el.hasAttribute('aria-haspopup') &&
      (el.getAttribute('aria-expanded') === null || (el.getAttribute('aria-expanded') === 'false' && !isComboboxLike(el))),
  );
  const prominentLast = lastOfSmallButtonGroups(buttonCandidates);
  for (const el of buttonCandidates) {
    if (deepQuerySelector(el, 'input, select, textarea')) continue; // a wrapper around a field, not a button
    const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
    const aria = (el.getAttribute('aria-label') || el.getAttribute('title') || '').trim();
    const label = text || aria;
    if (!label || label.length > 40) continue; // need a short, button-like label

    const structural = structuralSafety({ ...safetySignalsOf(el), isLastOfSmallButtonGroup: prominentLast.has(el) });
    if (!structural.safe) {
      excluded.push({ label, reason: structural.reason });
      continue;
    }
    if (DESTRUCTIVE_WORDS.test(label)) {
      excluded.push({ label, reason: 'matches a known destructive/navigational/submit word' });
      continue;
    }
    // Close-glyph or close/dismiss class → a close control that text-matching misses.
    if (/^[×✕✖x✗⨯]$/i.test(text)) continue;
    if (/\b(close|dismiss|cross|times)\b/i.test((el.getAttribute('class') || '') + ' ' + aria)) continue;
    // Probe as a 'toggle' so exploration reverts it after capturing (keeps the form
    // clean); the revealed controls are already merged with their activation path.
    push('toggle', label, el, aria || undefined);
  }
  return { triggers: out, excluded };
}

// Count of visible modal dialogs — the creation-dialog guard used by exploration.
export function visibleDialogCount(): number {
  return Array.from(document.querySelectorAll('[role="dialog"]')).filter(visible).length;
}

// --- F6 widget probe observation (ported from probe-widget.ts) --------------
// Observe what floating panel/rows appeared after the orchestrator typed a probe
// value into a widget. Pure read — never clicks, never commits.

export function probeObserve(want: string): WidgetObservation {
  const vis = (e: Element): boolean => (e as HTMLElement).getClientRects().length > 0;
  const txt = (e: Element): string => (e.textContent ?? '').replace(/\s+/g, ' ').trim();
  const clickable = (e: Element): boolean => {
    try {
      return getComputedStyle(e as HTMLElement).cursor === 'pointer';
    } catch {
      return false;
    }
  };
  const floating = (e: Element): boolean => {
    const p = getComputedStyle(e as HTMLElement).position;
    return p === 'absolute' || p === 'fixed';
  };
  const vw = window.innerWidth || 1920;
  const vh = window.innerHeight || 1080;
  const wl = want.toLowerCase();
  const wf = wl.split(/\s+/)[0] ?? wl;

  const matches: Element[] = [];
  // '*', not 'body *' — see the identical note in runtime/widgets/dropdown/
  // option-panels.ts: a ShadowRoot has no <body> of its own.
  for (const e of deepQuerySelectorAll(document, '*')) {
    if (!vis(e) || ['INPUT', 'TEXTAREA', 'SCRIPT', 'STYLE', 'LABEL'].includes(e.tagName)) continue;
    const t = txt(e).toLowerCase();
    if (t.length > 80 || !(t.includes(wl) || (wf.length >= 3 && t.includes(wf)))) continue;
    if (deepQuerySelector(e, 'input, textarea')) continue;
    matches.push(e);
  }

  const seen = new Set<Element>();
  const overlays: WidgetObservation['overlays'] = [];
  for (const m of matches) {
    let container: Element | null = null;
    let a: Element | null = m;
    for (let i = 0; i < 8 && a; i++) {
      const r = (a as HTMLElement).getBoundingClientRect();
      const full = r.width > vw * 0.9 && r.height > vh * 0.9;
      const role = a.getAttribute('role') ?? '';
      if (!full && (floating(a) || ['listbox', 'menu', 'dialog', 'grid'].includes(role))) container = a;
      a = a.parentElement;
    }
    if (!container || seen.has(container)) continue;
    seen.add(container);
    const r = (container as HTMLElement).getBoundingClientRect();
    const rowEls = deepQuerySelectorAll(container, '*').filter(
      (e) => vis(e) && (e.getAttribute('role') === 'option' || e.hasAttribute('cmdk-item') || clickable(e)) && txt(e) && txt(e).length < 80,
    );
    const rows = rowEls
      .filter((e) => !rowEls.some((o) => o !== e && o.contains(e)))
      .slice(0, 12)
      .map((e) => ({
        tag: e.tagName.toLowerCase(),
        role: e.getAttribute('role') ?? undefined,
        classes: (e.getAttribute('class') ?? '').split(/\s+/).filter(Boolean).concat(e.hasAttribute('cmdk-item') ? ['cmdk-item'] : []),
        clickable: clickable(e) || e.getAttribute('role') === 'option',
        text: txt(e).slice(0, 60),
      }));
    overlays.push({
      role: container.getAttribute('role') ?? undefined,
      classes: (container.getAttribute('class') ?? '').split(/\s+/).filter(Boolean),
      width: Math.round(r.width),
      height: Math.round(r.height),
      rows,
    });
  }
  return { viewport: { w: vw, h: vh }, overlays };
}
