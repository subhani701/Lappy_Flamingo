// structuralSafety() is the language-independent layer meant to close the
// most dangerous gap the English word lists leave open: a translated
// "Submit"/"Delete"/"Cerrar" button that matches none of them. These tests
// pin the three structural signals down directly, independent of language.

import { describe, it, expect } from 'vitest';
import { structuralSafety, isNativeSubmitOrReset, isDefaultFormSubmit, type ButtonSafetySignals } from './button-safety.js';

function signals(overrides: Partial<ButtonSafetySignals> = {}): ButtonSafetySignals {
  return {
    text: 'Enviar', // Spanish "Submit" — deliberately non-English throughout
    tagName: 'button',
    inForm: false,
    hasPopupOrExpanded: false,
    ...overrides,
  };
}

describe('isNativeSubmitOrReset', () => {
  it('is true for type="submit" regardless of the label language', () => {
    expect(isNativeSubmitOrReset(signals({ type: 'submit' }))).toBe(true);
  });
  it('is true for type="reset"', () => {
    expect(isNativeSubmitOrReset(signals({ type: 'reset' }))).toBe(true);
  });
  it('is false for type="button" or no type at all', () => {
    expect(isNativeSubmitOrReset(signals({ type: 'button' }))).toBe(false);
    expect(isNativeSubmitOrReset(signals({}))).toBe(false);
  });
});

describe('isDefaultFormSubmit', () => {
  it('is true for an untyped <button> inside a <form> — HTML defaults it to submit', () => {
    expect(isDefaultFormSubmit(signals({ inForm: true, type: undefined }))).toBe(true);
  });
  it('is false when the button carries an explicit (non-submit) type', () => {
    expect(isDefaultFormSubmit(signals({ inForm: true, type: 'button' }))).toBe(false);
  });
  it('is false outside a <form> — no default-submit semantics apply', () => {
    expect(isDefaultFormSubmit(signals({ inForm: false, type: undefined }))).toBe(false);
  });
  it('is false for a non-<button> element (e.g. role="button" on a <div>)', () => {
    expect(isDefaultFormSubmit(signals({ inForm: true, type: undefined, tagName: 'div' }))).toBe(false);
  });
});

describe('structuralSafety — the language-independent primary layer', () => {
  it('flags a native type="submit" button as unsafe regardless of its (non-English) label', () => {
    const verdict = structuralSafety(signals({ type: 'submit' }));
    expect(verdict.safe).toBe(false);
  });

  it('flags an untyped button inside a form as unsafe — the dangerous silent case', () => {
    const verdict = structuralSafety(signals({ inForm: true, type: undefined }));
    expect(verdict.safe).toBe(false);
  });

  it('flags the last button of a small (<=3) action row as unsafe, unless it is a dropdown trigger', () => {
    const verdict = structuralSafety(signals({ isLastOfSmallButtonGroup: true }));
    expect(verdict.safe).toBe(false);
  });

  it('does NOT flag the last-of-small-group signal when the button is a dropdown trigger', () => {
    const verdict = structuralSafety(signals({ isLastOfSmallButtonGroup: true, hasPopupOrExpanded: true }));
    expect(verdict.safe).toBe(true);
  });

  it('is safe for an ordinary reveal-toggle button with no structural submit signal at all', () => {
    const verdict = structuralSafety(signals({ type: 'button', inForm: true }));
    expect(verdict.safe).toBe(true);
  });
});
