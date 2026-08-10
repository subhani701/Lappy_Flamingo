// Locator ladder (Learner v2, F1) — LEARNER-V2-DESIGN §3.2, why.md §F1.
//
// Turns one control's signals into an ORDERED locator chain (primary + fallbacks),
// the §3.2 "accessibility-first with fallbacks" contract. This replaces the old
// one-shot rule that emitted a bare `getByRole:${tag}` — which on this portal
// produced the invalid, non-unique `getByRole:input` and collapsed six distinct
// fields onto one locator (see why.md §E).
//
// Ground truth from the team's real Playwright suite (383 files): there is NO
// `input` role; text→textbox, number→spinbutton, select→combobox. Their de-facto
// ladder is getByRole(role,{name}) → getByLabel → getByPlaceholder → [data-field]/
// #id/[name]. We adapt it to what OUR run-time resolver actually resolves today:
//   - findByLabel (monitor.ts) is proximity-based and robust on this portal, so a
//     labelled field's PRIMARY is getByLabel;
//   - getByRole-with-name is not reliable for empty inputs in our resolver yet, so
//     we don't emit it as a primary — placeholder/#id/[name] CSS carry the
//     unlabelled case, and all of these DO resolve (bare CSS → querySelector).
// The result is a real fallback chain the healer can also lean on.

// Repeated fields (Accounting 1-4, or the same field in an AR and an AP section)
// fuse to ONE on-page label, so their `getByLabel:<name>` primaries collide — every
// clone resolves to the FIRST match and the rest are dropped as duplicates. This
// rewrites each clone's PRIMARY to a positional `getByLabelNth:<name>|<k>` (the k-th
// control with that label, in document = capture order), so every clone is uniquely
// addressable. Composite groups and non-label locators are left alone. Mutates in place.
export function disambiguateDuplicateLocators(controls: Array<{ locator: string; composite?: unknown }>): void {
  const groups = new Map<string, Array<{ locator: string }>>();
  for (const c of controls) {
    if (c.composite) continue;
    const arr = groups.get(c.locator);
    if (arr) arr.push(c);
    else groups.set(c.locator, [c]);
  }
  for (const [loc, group] of groups) {
    if (group.length < 2) continue;
    const m = /^getByLabel:(.+)$/.exec(loc);
    if (!m) continue; // non-label duplicates → left for dedupe + honest reporting
    group.forEach((c, i) => {
      c.locator = `getByLabelNth:${m[1]}|${i + 1}`;
    });
  }
}

export interface LocatorSignals {
  tag: string; // 'input' | 'textarea' | 'select' | 'button' | 'div'
  type?: string; // input type attribute
  role?: string; // aria role attribute
  name?: string; // best semantic name (from the name-resolver)
  nameOnPage?: boolean; // the name came from an on-page label source → getByLabel-resolvable
  placeholder?: string;
  domId?: string; // element id attribute
  nameAttr?: string; // element name attribute
  dataField?: string; // nearest [data-field] ancestor value
  containerClass?: string; // nearest row-scoped container class (unique per repeatable row)
}

export interface LocatorChain {
  primary: string;
  fallbacks: string[];
}

// The ARIA role a control really exposes — matches how getByRole is used in the
// wild (and lets the quality gate reason about it). NEVER returns "input".
export function ariaRoleFor(sig: { tag: string; type?: string; role?: string }): string {
  const role = (sig.role ?? '').toLowerCase();
  if (role) return role;
  const tag = sig.tag.toLowerCase();
  const type = (sig.type ?? '').toLowerCase();
  if (tag === 'select') return 'combobox';
  if (tag === 'textarea') return 'textbox';
  if (tag === 'button') return 'button';
  if (tag === 'input') {
    if (type === 'number') return 'spinbutton';
    if (type === 'checkbox') return 'checkbox';
    if (type === 'radio') return 'radio';
    return 'textbox'; // text | email | tel | url | search | password | (none)
  }
  return tag;
}

// A CSS attribute-value is quoted; escape the two chars that would break it.
const escapeAttr = (s: string): string => s.replace(/["\\]/g, '\\$&');

// Which element a name/placeholder/data-field selector should target.
const tagSelector = (tag: string): string => {
  const t = tag.toLowerCase();
  return t === 'textarea' || t === 'select' ? t : 'input';
};

// SAPUI5 auto-generates an id (`__page0`, `__table0`, or a view-prefixed
// `__xmlview0--input1`) for any control the app didn't explicitly name — and
// SAP's own docs say these "can change whenever the control structure of the
// app changes" (help.sap.com, "Stable IDs: All You Need to Know"). The
// leading double-underscore is SAP's own deliberate marker distinguishing an
// auto id from a real one — a genuine custom id essentially never collides
// with this shape, so excluding it from the fallback chain entirely (rather
// than letting it silently resolve to the WRONG element after the app's next
// deploy) is a safe, one-sided trade.
const UNSTABLE_AUTO_ID = /^(__[a-zA-Z]+\d+)(--[\w-]+)*$/;
export const isUnstableAutoId = (id: string): boolean => UNSTABLE_AUTO_ID.test(id);

const idSelector = (id: string): string => (/^[A-Za-z_][\w-]*$/.test(id) ? `#${id}` : `[id="${escapeAttr(id)}"]`);
const placeholderSelector = (tag: string, ph: string): string => `${tagSelector(tag)}[placeholder="${escapeAttr(ph)}"]`;
const nameSelector = (tag: string, n: string): string => `${tagSelector(tag)}[name="${escapeAttr(n)}"]`;
const dataFieldSelector = (tag: string, df: string): string => `[data-field="${escapeAttr(df)}"] ${tagSelector(tag)}`;
// A row-scoped container (e.g. popover-container-emails_0_email_type_id) uniquely
// identifies ONE repeatable row's control even when its placeholder is shared
// across rows — the disambiguator the Playwright suite relies on.
const containerSelector = (tag: string, cc: string): string => `[class*="${escapeAttr(cc)}"] ${tagSelector(tag)}`;

// A locator that identifies NOTHING specific — a bare role/tag with no name. The
// quality gate (F2) treats a step whose primary is degenerate as NOT covered.
export function isDegenerateLocator(primary: string): boolean {
  const p = primary.trim();
  // getByRole:<role> with no [name=...] qualifier, or a bare tag/role token.
  if (/^getByRole:[a-z]+$/i.test(p)) return true;
  if (/^getByLabel:\s*$/i.test(p)) return true;
  if (/^[a-z]+$/i.test(p)) return true; // bare tag like "input"
  return false;
}

// Build the ordered chain. Order encodes preference; duplicates are dropped.
export function buildLocatorChain(sig: LocatorSignals): LocatorChain {
  const cands: string[] = [];
  const push = (loc: string | undefined): void => {
    if (loc && !cands.includes(loc)) cands.push(loc);
  };

  const label = sig.name && sig.nameOnPage ? `getByLabel:${sig.name}` : undefined;
  const container = sig.containerClass ? containerSelector(sig.tag, sig.containerClass) : undefined;
  const ph = sig.placeholder ? placeholderSelector(sig.tag, sig.placeholder) : undefined;
  const byId = sig.domId && !isUnstableAutoId(sig.domId) ? idSelector(sig.domId) : undefined;
  const byName = sig.nameAttr ? nameSelector(sig.tag, sig.nameAttr) : undefined;
  const byData = sig.dataField ? dataFieldSelector(sig.tag, sig.dataField) : undefined;

  if (label) {
    // Labelled field: accessibility-first primary, structural CSS as fallbacks.
    push(label);
    push(container);
    push(ph);
    push(byId);
    push(byName);
    push(byData);
  } else {
    // Unlabelled / generically-named: the row-scoped container is the STRONGEST
    // unique anchor (a shared placeholder like "Select Type" repeats across rows),
    // then placeholder, id, name, data-field.
    push(container);
    push(ph);
    push(byId);
    push(byName);
    push(byData);
    // A weak/generic name is still worth a last-resort getByLabel attempt.
    if (sig.name) push(`getByLabel:${sig.name}`);
  }

  if (cands.length === 0) {
    // Nothing distinguishing at all: emit a role locator (with name if we have
    // one) — never a bare `getByRole:input`. This will be flagged by the quality
    // gate as degenerate unless a name qualifies it.
    const role = ariaRoleFor(sig);
    push(sig.name ? `getByRole:${role}[name="${escapeAttr(sig.name)}"]` : `getByRole:${role}`);
  }

  return { primary: cands[0]!, fallbacks: cands.slice(1) };
}
