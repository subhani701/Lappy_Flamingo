// Snapshot normalization (§4.1 "structured snapshot").
//
// Turns Playwright's raw ariaSnapshot YAML into a stable, minimal structure:
// the fillable controls (each with its visible label) and the buttons that
// could be the submit, scoped to the form itself.
//
// Why: the same page should always yield the same input to the model
// (determinism), and the model should see the fields cleanly rather than buried
// in page chrome. Pure logic — string in, structure out — so it is unit-tested.
//
// Two facts about real (React) portals drove the shape here, neither of which
// the clean mock exposed:
//   1. The form is preceded by a nav banner. We must scope to the form or the
//      logo button gets mistaken for submit. The form's title heading marks
//      where it begins.
//   2. A control's accessible name is often a placeholder shared by several
//      fields (POL and POD are both "Country, Port, Airport"). The field's real
//      identity is the visible `text:` label on the preceding line, which we
//      pair with the control.

export type ControlRole = 'textbox' | 'combobox' | 'checkbox' | 'spinbutton';

export interface Field {
  role: ControlRole;
  // The accessible name — may be empty, a placeholder, or a current value, and
  // may collide with another field's. Not a reliable identity on its own.
  name: string;
  // The visible text label paired from the preceding line. This is the field's
  // human identity ("POL", "POD") and what disambiguates a shared placeholder.
  label?: string;
  options?: string[];
}

export interface NormalizedForm {
  // Level-2+ headings, in order. The first one also marks where the form begins.
  sections: string[];
  fields: Field[];
  // Every named button inside the form, in document order. The real submit is
  // one of these; the model ranks them and a human confirms (§4.1 step 5). We
  // deliberately do NOT pick one here — a wrong guess about submit is unsafe.
  submitCandidates: string[];
}

const CONTROL_ROLES = new Set<string>(['textbox', 'combobox', 'checkbox', 'spinbutton']);

// One line of ariaSnapshot: `<indent>- <role> "<name>" [attrs]`.
const LINE = /^(\s*)-\s+([a-z]+)(?:\s+"([^"]*)")?/;

// A visible text label: `- text: <content>` (unquoted, so LINE misses its body).
const TEXT_LINE = /^\s*-\s+text:\s*(.+)$/;

// Does the snapshot have a form title heading to scope to? If not, we capture
// from the top (the whole snapshot is the form).
const HAS_FORM_HEADING = /- heading "[^"]*" \[level=[2-9]/;

// Drop the trailing " *" required-marker and surrounding whitespace.
function cleanLabel(text: string): string {
  return text.replace(/\s*\*\s*$/, '').trim();
}

export function normalizeSnapshot(snapshot: string): NormalizedForm {
  const sections: string[] = [];
  const fields: Field[] = [];
  const submitCandidates: string[] = [];

  // Skip page chrome until the form's title heading. If the snapshot has no
  // such heading, treat the whole thing as the form.
  let formStarted = !HAS_FORM_HEADING.test(snapshot);
  let currentCombobox: Field | null = null; // the combobox whose options we're collecting
  let lastText: string | null = null; // the visible label seen on the preceding line
  // A just-captured checkbox's accessible name. In this app a checkbox is
  // labelled by the text that FOLLOWS it; if that text equals the name, it is
  // the checkbox's own label and must not leak to the next control.
  let pendingCheckboxName: string | null = null;

  for (const raw of snapshot.split('\n')) {
    const line = raw.replace(/\s+$/, '');

    // A visible text label.
    const textMatch = TEXT_LINE.exec(line);
    if (textMatch) {
      const content = cleanLabel(textMatch[1] ?? '');
      if (pendingCheckboxName !== null && content === pendingCheckboxName) {
        // The preceding checkbox's own trailing label — swallow it.
        pendingCheckboxName = null;
        lastText = null;
        currentCombobox = null;
        continue;
      }
      pendingCheckboxName = null;
      if (content) lastText = content; // otherwise remember it for the next control
      currentCombobox = null;
      continue;
    }

    const match = LINE.exec(line);
    if (!match) {
      currentCombobox = null;
      continue;
    }

    const role = match[2] ?? '';
    const name = match[3] ?? '';

    if (role === 'option') {
      // An option belongs to the combobox we last saw. Skip the placeholder.
      if (currentCombobox && name && !/^—|^-?\s*select/i.test(name)) {
        (currentCombobox.options ??= []).push(name);
      }
      continue;
    }

    currentCombobox = null;

    if (role === 'heading') {
      // Level-2+ headings are form sections; the first also opens the form.
      // Level-1 is the portal title (page chrome), not a section.
      if (name && !/\[level=1\]/.test(line)) {
        sections.push(name);
        formStarted = true;
      }
      lastText = null; // a new section drops any dangling label
      pendingCheckboxName = null;
      continue;
    }

    // Below here is form content — ignore it until the form has started.
    if (!formStarted) {
      lastText = null;
      continue;
    }

    if (role === 'button') {
      // Collect as a submit candidate; do not pick. A button also ends the
      // current label context.
      if (name) submitCandidates.push(name);
      lastText = null;
      pendingCheckboxName = null;
      continue;
    }

    if (CONTROL_ROLES.has(role) && (name || lastText)) {
      const field: Field = { role: role as ControlRole, name };
      if (role === 'checkbox') {
        // Checkboxes are labelled by trailing text; their accessible name is
        // the identity. Only fall back to a leading label if they have no name.
        if (!name && lastText) field.label = lastText;
        pendingCheckboxName = name || null;
      } else {
        // Text/combobox/spinbutton are labelled by the preceding text.
        if (lastText) field.label = lastText;
        pendingCheckboxName = null;
      }
      lastText = null; // consume the label so the next control can't reuse it
      fields.push(field);
      if (role === 'combobox') currentCombobox = field;
      continue;
    }

    // img / paragraph / switch / etc. — not a control and not a label. Leave
    // lastText intact so an <img> sitting between a label and its control
    // (common in these forms) stays transparent.
  }

  return { sections, fields, submitCandidates };
}

// The field's identity for the prompt: prefer the visible label, fall back to
// the accessible name.
function identity(field: Field): string {
  return field.label ?? field.name;
}

// Render for the LLM prompt — role + identity per line, options inline, so the
// existing "accessibility tree" prompt framing still fits. When the accessible
// name differs from the visible label, show both: the label is what the field
// means, the name is what a getByLabel/getByPlaceholder locator would match.
export function renderForPrompt(form: NormalizedForm): string {
  const lines: string[] = [];
  if (form.sections.length > 0) {
    lines.push(`Sections: ${form.sections.join(', ')}`, '');
  }
  for (const field of form.fields) {
    const id = identity(field);
    const aka = field.label && field.name && field.label !== field.name ? ` (accessible name: "${field.name}")` : '';
    const opts = field.options?.length ? ` — options: ${field.options.join('; ')}` : '';
    lines.push(`- ${field.role} "${id}"${aka}${opts}`);
  }
  if (form.submitCandidates.length > 0) {
    lines.push('', 'Submit candidates (pick the real submit; the rest are other buttons):');
    form.submitCandidates.forEach((name, i) => lines.push(`  ${i + 1}. "${name}"`));
  }
  return lines.join('\n');
}
