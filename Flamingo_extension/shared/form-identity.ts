// Detecting when a newly-learned form's identity looks like it collides with,
// or fragments, an existing one on the same portal. `formId` is 100%
// operator-chosen free text with no check against what's already there — real
// proposal data on this project already shows the same likely form fragmented
// across `ar`, `ar2`, `ar3`, `ar4`, `ar7`, `arq`, `arqw`, `arwe` for one
// portal (an operator re-learning the same form under a slightly different
// typed slug each session), and nothing stops the OPPOSITE mistake either — a
// completely different form reusing a formId that already means something
// else, silently overwriting it on ratify.
//
// This is a pure comparison: always warns, never blocks. Ratifying a form
// really can legitimately reuse a formId (a portal redesign that keeps the
// same logical form), so the decision stays with the human — this only makes
// sure they see it.

export interface FormIdentity {
  formId: string;
  heading: string;
  entryUrl: string;
}

export type IdentityWarningKind = 'reused-formid' | 'fragmented-form';

export interface IdentityWarning {
  kind: IdentityWarningKind;
  message: string;
  relatedFormId: string;
}

// Compare by pathname only — a query string or hash often carries a record id
// or session token that varies run to run for the SAME logical form, and
// would otherwise defeat the "same URL" signal entirely.
function normalizedPath(url: string): string {
  try {
    const u = new URL(url);
    return (u.pathname || '/').replace(/\/+$/, '').toLowerCase() || '/';
  } catch {
    // Not a parseable absolute URL (e.g. a relative path, or empty) — compare
    // the raw, trimmed, lower-cased string instead of failing silently closed.
    return url.trim().replace(/\/+$/, '').toLowerCase();
  }
}

function headingTokens(heading: string): Set<string> {
  return new Set(
    heading
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length > 0),
  );
}

// Jaccard similarity of the two headings' word-token sets — matches this
// codebase's existing "compare by normalized token overlap" convention
// (shared/structural-core.ts's column-coverage check uses the same idea).
function headingSimilarity(a: string, b: string): number {
  const ta = headingTokens(a);
  const tb = headingTokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let intersection = 0;
  for (const t of ta) if (tb.has(t)) intersection++;
  const union = ta.size + tb.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

const HEADING_SIMILARITY_THRESHOLD = 0.7;

// Compare a candidate (about to be saved/ratified) against every OTHER form
// already known on the same portal. Two independent signals, checked against
// every existing identity:
//   - same formId, but the URL/heading look like a DIFFERENT form → the
//     formId is being reused for something else (a real overwrite risk).
//   - a DIFFERENT formId, but the URL or heading look like the SAME form →
//     this form is fragmenting across multiple formIds.
export function checkFormIdentity(candidate: FormIdentity, existing: FormIdentity[]): IdentityWarning[] {
  const warnings: IdentityWarning[] = [];
  const candidatePath = normalizedPath(candidate.entryUrl);

  for (const other of existing) {
    if (other.formId === candidate.formId) {
      // Same formId: only a concern if the two otherwise look like different
      // forms. An empty heading/URL on either side isn't enough evidence to
      // warn about — that's simply a form the meta-capture couldn't name.
      const samePath = candidatePath !== '' && candidatePath === normalizedPath(other.entryUrl);
      const similarHeading = headingSimilarity(candidate.heading, other.heading) >= HEADING_SIMILARITY_THRESHOLD;
      if (!samePath && !similarHeading && (other.heading || other.entryUrl)) {
        warnings.push({
          kind: 'reused-formid',
          relatedFormId: other.formId,
          message: `formId "${candidate.formId}" was previously learned for a form with heading "${other.heading || '(none)'}" at a different URL — ratifying will overwrite that form's recipe under this id.`,
        });
      }
      continue;
    }

    const samePath = candidatePath !== '' && candidatePath === normalizedPath(other.entryUrl);
    const similarHeading = headingSimilarity(candidate.heading, other.heading) >= HEADING_SIMILARITY_THRESHOLD;
    if (samePath || similarHeading) {
      warnings.push({
        kind: 'fragmented-form',
        relatedFormId: other.formId,
        message: `This looks like the same form already learned as "${other.formId}" (${samePath ? 'same URL' : 'similar heading'}) — consider re-learning under that id instead of creating a new one.`,
      });
    }
  }

  return warnings;
}
