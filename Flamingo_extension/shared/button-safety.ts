// Deciding whether a button is safe for the exploration engine to click.
//
// Two layers, checked in order:
//
//   1. STRUCTURAL signals — language-independent, because they don't read the
//      button's TEXT at all. A translated "Submit"/"Delete"/"Cerrar" button
//      matches none of the English word lists below, so on a non-English
//      portal those lists are silent no-ops for exactly the buttons they
//      exist to exclude. The structural layer closes the most dangerous case
//      — a REAL native form submit — regardless of what language it's
//      labelled in.
//   2. The English word lists (SECONDARY / legacy) — still useful for
//      JS-intercepted SPA buttons with no native form/type signal at all
//      (a <div role="button"> with an onClick handler that calls an API and
//      navigates away, which no structural check can see), but they are a
//      backstop, not the primary defense.
//
// Consolidated here from five previously separate, drifting copies
// (capture.ts's SUBMIT_RE/ACTION/DESTRUCTIVE, structural.ts's SUBMIT_WORD) so
// there is exactly one place to update this vocabulary.

export interface ButtonSafetySignals {
  text: string; // visible text, whitespace-collapsed and trimmed
  ariaLabel?: string;
  className?: string;
  tagName: string; // lowercase
  type?: string; // the `type` attribute, lowercased, if present
  inForm: boolean; // is there an ancestor <form>?
  hasPopupOrExpanded: boolean; // aria-haspopup or aria-expanded present — a dropdown trigger, not a submit
  // Soft, structural (not textual) prominence signal for JS-intercepted SPA
  // submits, which carry no native form/type marker at all: is this button
  // the LAST one, in document order, among a small (≤3) group of sibling
  // buttons in the form? Real submit/primary-action buttons are overwhelmingly
  // the last button in a small action row. Computed by the caller (capture.ts
  // has the DOM); deliberately NOT computed here so this stays pure and
  // testable without a live layout engine.
  isLastOfSmallButtonGroup?: boolean;
}

export type SafetyVerdict = { safe: false; reason: string } | { safe: true };

// --- word lists (secondary / legacy layer) ----------------------------------

export const SUBMIT_WORDS = /^(save|submit|create|book|confirm|update|place|send)\b/i;

export const ACTION_WORDS =
  /^(add|save|submit|cancel|close|reset|create|confirm|book|update|view|recommend|export|document|next|back|search|delete|remove|edit|upload|choose|select|validate|verify|connect|test|check|apply|ok|retry|refresh|browse|clear)\b/i;

export const DESTRUCTIVE_WORDS =
  /\b(save|submit|create|book|confirm|update|delete|remove|cancel|close|discard|reset|logout|log ?out|sign ?out|sign ?in|log ?in|login|register|back|next|previous|prev|continue|proceed|finish|pay|checkout|approve|reject|send|search|filter|sort|export|import|print|download|upload|validate|verify|connect|test|calculate|generate|refresh|reload|clear|apply|ok|yes|no|edit|view|open|preview|help|home|menu|dashboard|profile|account|settings?|notifications?|inbox|messages|cart|logo|skip)\b/i;

// structural.ts's G3 explorer skips only submit-shaped interactions (a
// narrower list than DESTRUCTIVE — G3 already excludes nav/dialog-closing
// clicks by other means), so it keeps its own, smaller word list.
export const SUBMIT_SHAPED_WORDS = /^(save|submit|create|book|confirm|update|delete|remove|send|proceed|finish)\b/i;

// --- structural layer --------------------------------------------------------

// A native <button type="submit"/"reset"> or <input type="submit"/"reset"> —
// the browser itself submits/resets the form on click, regardless of what the
// button's text says. Always unsafe.
export function isNativeSubmitOrReset(s: ButtonSafetySignals): boolean {
  const type = (s.type ?? '').toLowerCase();
  return type === 'submit' || type === 'reset';
}

// HTML defaults an untyped <button> inside a <form> to type="submit" — so a
// button with NO type attribute at all, sitting inside a <form>, submits the
// page exactly like an explicit type="submit" would. This is the single most
// dangerous unguarded case on a non-English portal: "Enviar"/"Отправить" with
// no type attribute submits just like "Submit" does, and no English word list
// will ever catch it because it never reads the text at all.
export function isDefaultFormSubmit(s: ButtonSafetySignals): boolean {
  return s.tagName === 'button' && s.inForm && !s.type;
}

// Structural safety check — run BEFORE any word list. Returns unsafe for a
// real (or highly-likely) submit/reset regardless of language; the caller
// layers the word lists on top for the cases this can't see (JS-intercepted
// SPA buttons with no native form/type signal at all).
export function structuralSafety(s: ButtonSafetySignals): SafetyVerdict {
  if (isNativeSubmitOrReset(s)) {
    return { safe: false, reason: `native type="${(s.type ?? '').toLowerCase()}" — submits/resets the form regardless of its label` };
  }
  if (isDefaultFormSubmit(s)) {
    return { safe: false, reason: 'untyped <button> inside a <form> — defaults to type="submit" regardless of its label' };
  }
  if (s.isLastOfSmallButtonGroup && !s.hasPopupOrExpanded) {
    return { safe: false, reason: 'last button of a small action row — likely the primary/submit action regardless of its label' };
  }
  return { safe: true };
}

// A button excluded from exploration, with why — returned (never silently
// dropped) so the operator/reviewer can see what was skipped and why.
export interface ExcludedButton {
  label: string;
  reason: string;
}
