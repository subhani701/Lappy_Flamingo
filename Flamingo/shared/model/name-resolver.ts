// Semantic name resolution (Learner v2) — LEARNER-V2-DESIGN §5.
//
// Every extracted control must be SELF-DESCRIBING before the LLM binds it. The
// extractor gathers raw evidence per control from many sources (in-page); this
// module FUSES that evidence deterministically into one confidence-ranked name,
// rejects generic names ("Dropdown", "×", a bare separator), decomposes grouped
// inputs (L × B × H) by position, and disambiguates duplicates. Pure + testable;
// no portal-specific logic.

export interface NameEvidence {
  ariaLabel?: string;
  ariaLabelledby?: string; // already resolved to text
  labelFor?: string; // <label for=id>
  wrappingLabel?: string; // enclosing <label>
  ariaDescribedby?: string;
  tableHeader?: string; // column/row header of the control's grid cell
  legend?: string; // enclosing <fieldset><legend>
  section?: string; // nearest heading above
  proximity?: string; // nearest preceding text
  placeholder?: string;
  ownText?: string; // button/tile text
  containerClass?: string; // row/field container class (popover-container-<field>…)
  // Set when the control is one of a run of sibling inputs sharing a labelled
  // container (dimensions, date parts). token = the container-label piece for
  // this position ("L" of "L × B × H"), if derivable.
  group?: { label?: string; index: number; count: number; placeholder?: string; token?: string };
}

export interface ResolvedName {
  name: string;
  confidence: number;
  source: string;
}

const clean = (s: string | undefined | null): string => (s ?? '').replace(/\s+/g, ' ').trim();

// This React portal names each field's popover container after the field itself
// (popover-container-role, popover-container-department, …). When a field's own
// label is missing or noisy, that class is a strong, GENERAL identity signal (a
// framework convention, not a hardcoded field). Derive a clean word or two from
// it: strip the framework prefix, the trailing `_id`, and any row-index segments.
//   popover-container-role                        → "Role"
//   popover-container-emails_0_email_type_id      → "Emails Email Type"
export function containerToken(cc?: string): string {
  if (!cc) return '';
  const t = clean(cc)
    .replace(/^popover-container-/i, '')
    .replace(/_id$/i, '')
    .replace(/_\d+/g, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  return t;
}
const titleCase = (s: string): string => s.replace(/\b[a-z]/g, (m) => m.toUpperCase());

const GENERIC = /^(dropdown|select|choose|search|combobox|options?|button|textbox|input|field|value|picker|none|null|undefined|n\/?a|--+|—+|item|entry|toggle|switch)$/i;

// A name carries no meaning if it's empty, a single char, pure punctuation
// (× - / : *), or a known generic widget word.
export function isGeneric(s: string): boolean {
  const t = clean(s);
  if (!t) return true;
  if (t.length <= 1) return true;
  if (!/[a-z0-9]/i.test(t)) return true;
  return GENERIC.test(t);
}

// Fuse one control's evidence into the best single name.
export function resolveName(ev: NameEvidence): ResolvedName {
  const cands: Array<{ name: string; base: number; source: string }> = [];
  const add = (v: string | undefined, base: number, source: string): void => {
    const n = clean(v);
    if (n) cands.push({ name: n, base, source });
  };

  add(ev.ariaLabelledby, 0.95, 'aria-labelledby');
  add(ev.ariaLabel, 0.92, 'aria-label');
  add(ev.labelFor, 0.9, 'label[for]');
  add(ev.wrappingLabel, 0.85, 'wrapping-label');
  add(ev.tableHeader, 0.82, 'table-header');

  // Group decomposition — ONLY when the container label split into a real
  // per-position token (e.g. "L × B × H" → "L"/"B"/"H"). Without a token it's not
  // a decomposable group (two unrelated inputs that merely share a container), so
  // we don't emit noise like "Enquiry 1" — the input's own proximity label wins.
  // A token is meaningful if it contains a letter/digit (so "L"/"B"/"H" pass but
  // separators "×"/"-" don't) — single letters are valid positional tokens.
  if (ev.group?.token && /[a-z0-9]/i.test(ev.group.token) && clean(ev.group.token).length <= 12) {
    const label = clean(ev.group.label);
    const token = clean(ev.group.token);
    add(label && !isGeneric(label) ? `${label} ${token}` : token, 0.7, 'group');
  }

  add(ev.proximity, 0.55, 'proximity');
  add(ev.ariaDescribedby, 0.5, 'aria-describedby');
  add(ev.ownText, 0.5, 'own-text');
  add(ev.placeholder, 0.35, 'placeholder');

  // Generic candidates are heavily penalised — they only win if nothing else.
  const scored = cands
    .map((c) => ({ ...c, conf: isGeneric(c.name) ? c.base * 0.12 : c.base }))
    .sort((a, b) => b.conf - a.conf);

  const best = scored[0];
  const section = clean(ev.section);

  // Container-class identity: use it when the best name is missing, generic, or
  // SECTION-CONTAMINATED (the section title bled into a proximity label, e.g. a
  // Role field resolving to "Professional Information Information"). The framework
  // container `popover-container-role` names it precisely. Ranked above the raw
  // section fallback, below any genuine label.
  const token = containerToken(ev.containerClass);
  const contaminated = Boolean(best && section && clean(best.name).toLowerCase().startsWith(section.toLowerCase()));
  if (token && !isGeneric(token) && (!best || isGeneric(best.name) || contaminated)) {
    return { name: titleCase(token), confidence: 0.6, source: 'container' };
  }

  // If the best name is still generic (or absent), fall back to the section
  // heading as context — a real place is better than "Dropdown".
  if ((!best || isGeneric(best.name)) && section && !isGeneric(section)) {
    return { name: section, confidence: 0.45, source: 'section' };
  }
  if (!best) return { name: section || '', confidence: 0.1, source: 'none' };
  return { name: best.name, confidence: best.conf, source: best.source };
}

// Second pass over ALL controls: give any two controls that resolved to the same
// name a distinguishing suffix — their section/legend when those differ, else an
// ordinal. Prevents duplicate "Temperature Regime" from being unmappable.
export function disambiguate(items: Array<{ ev: NameEvidence; resolved: ResolvedName }>): ResolvedName[] {
  const out = items.map((it) => ({ ...it.resolved }));
  const groups = new Map<string, number[]>();
  out.forEach((r, i) => {
    const k = r.name.toLowerCase();
    const arr = groups.get(k);
    if (arr) arr.push(i);
    else groups.set(k, [i]);
  });

  for (const idxs of groups.values()) {
    if (idxs.length < 2 || !out[idxs[0]!]!.name) continue;
    const ctxOf = (i: number): string => {
      const ev = items[i]!.ev;
      const c = clean(ev.legend) || clean(ev.section) || clean(ev.ariaDescribedby) || '';
      return isGeneric(c) ? '' : c;
    };
    const ctxs = idxs.map(ctxOf);
    const distinct = new Set(ctxs.filter(Boolean)).size === idxs.length;
    idxs.forEach((i, n) => {
      out[i]!.name = distinct && ctxs[n] ? `${out[i]!.name} (${ctxs[n]})` : `${out[i]!.name} ${n + 1}`;
    });
  }
  return out;
}
