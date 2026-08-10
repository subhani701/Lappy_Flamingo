// Field validation probing — the safe alternative to a submit-and-see
// fuzzer (see validate.ts's own doc comment for why this is safe: every
// signal read here is a pure client-side constraint-validation/blur signal,
// never a submit event, never a network request). These tests prove:
//   1. probeValueFor picks a real boundary/format value per constraint,
//      never guessing at a field with nothing constrained on it.
//   2. probeFieldValidation actually fills, blurs, reads, and RESTORES —
//      the field always ends up exactly where it started.
//   3. A credential field is never touched, even if a caller's target list
//      includes one (defense in depth, matching capture.ts's redaction).
//   4. Submit is never called, anywhere, by anything in this file.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { probeValueFor, probeFieldValidation } from './validate.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('probeValueFor — live constraint-based decision, never a blind guess', () => {
  it('probes an empty string for a required field', () => {
    document.body.innerHTML = `<input id="name" required />`;
    expect(probeValueFor(document.getElementById('name')!)).toBe('');
  });

  it('probes one character over maxlength', () => {
    document.body.innerHTML = `<input id="code" maxlength="4" />`;
    expect(probeValueFor(document.getElementById('code')!)).toBe('xxxxx');
  });

  it('probes an out-of-range number above max', () => {
    document.body.innerHTML = `<input id="qty" type="number" max="10" />`;
    expect(probeValueFor(document.getElementById('qty')!)).toBe('11');
  });

  it('probes an out-of-range number below min when there is no max', () => {
    document.body.innerHTML = `<input id="qty" type="number" min="1" />`;
    expect(probeValueFor(document.getElementById('qty')!)).toBe('0');
  });

  it('probes a malformed value for type="email"', () => {
    document.body.innerHTML = `<input id="e" type="email" />`;
    expect(probeValueFor(document.getElementById('e')!)).toBe('not-an-email');
  });

  it('probes a pattern-violating value when a pattern is set', () => {
    document.body.innerHTML = `<input id="p" pattern="[0-9]+" />`;
    expect(probeValueFor(document.getElementById('p')!)).toBe('§invalid§');
  });

  it('returns null for a plain, unconstrained text field — nothing worth probing', () => {
    document.body.innerHTML = `<input id="plain" type="text" />`;
    expect(probeValueFor(document.getElementById('plain')!)).toBeNull();
  });

  it('returns null for a non-input/textarea element (e.g. a custom div-based control)', () => {
    document.body.innerHTML = `<div id="custom" role="combobox"></div>`;
    expect(probeValueFor(document.getElementById('custom')!)).toBeNull();
  });
});

describe('probeFieldValidation — fills, blurs, reads, and ALWAYS restores', () => {
  it('reports the native required message and restores the original (empty) value', async () => {
    document.body.innerHTML = `<input id="email" type="email" required />`;
    const results = await probeFieldValidation([{ locator: '#email', accessibleName: 'Email' }], 5);
    expect(results).toHaveLength(1);
    expect(results[0]!.valid).toBe(false);
    expect(results[0]!.validationMessage.length).toBeGreaterThan(0);
    expect((document.getElementById('email') as HTMLInputElement).value).toBe('');
  });

  it('restores a NON-empty original value exactly, not just to blank', async () => {
    document.body.innerHTML = `<input id="code" maxlength="4" value="AB12" />`;
    await probeFieldValidation([{ locator: '#code', accessibleName: 'Code' }], 5);
    expect((document.getElementById('code') as HTMLInputElement).value).toBe('AB12');
  });

  it('never touches a credential field, even if the caller\'s target list includes one', async () => {
    document.body.innerHTML = `<input id="pw" type="password" required value="hunter2" />`;
    const results = await probeFieldValidation([{ locator: '#pw', accessibleName: 'Password' }], 5);
    expect(results).toHaveLength(0);
    expect((document.getElementById('pw') as HTMLInputElement).value).toBe('hunter2');
  });

  it('never touches a field with autocomplete="current-password" either, regardless of type', async () => {
    document.body.innerHTML = `<input id="pw2" type="text" autocomplete="current-password" required value="hunter2" />`;
    const results = await probeFieldValidation([{ locator: '#pw2', accessibleName: 'Password' }], 5);
    expect(results).toHaveLength(0);
    expect((document.getElementById('pw2') as HTMLInputElement).value).toBe('hunter2');
  });

  it('skips a disabled field without error', async () => {
    document.body.innerHTML = `<input id="d" required disabled />`;
    const results = await probeFieldValidation([{ locator: '#d', accessibleName: 'Disabled' }], 5);
    expect(results).toHaveLength(0);
  });

  it('skips a field with nothing constrained, reporting no result rather than a fabricated one', async () => {
    document.body.innerHTML = `<input id="plain" type="text" />`;
    const results = await probeFieldValidation([{ locator: '#plain', accessibleName: 'Plain' }], 5);
    expect(results).toHaveLength(0);
  });

  it('skips silently (never throws) when the locator does not resolve at all', async () => {
    document.body.innerHTML = ``;
    const results = await probeFieldValidation([{ locator: '#missing', accessibleName: 'Missing' }], 5);
    expect(results).toEqual([]);
  });

  it('one unresolvable target never blocks the rest of the batch', async () => {
    document.body.innerHTML = `<input id="ok" type="email" required />`;
    const results = await probeFieldValidation(
      [
        { locator: '#missing', accessibleName: 'Missing' },
        { locator: '#ok', accessibleName: 'OK' },
      ],
      5,
    );
    expect(results).toHaveLength(1);
    expect(results[0]!.accessibleName).toBe('OK');
  });

  it('never calls click()/submit() on anything — the whole point of this file', async () => {
    document.body.innerHTML = `
      <form id="f"><input id="email" type="email" required /><button type="submit">Save</button></form>`;
    const form = document.getElementById('f') as HTMLFormElement;
    const submitSpy = vi.fn();
    form.addEventListener('submit', submitSpy);
    const btnClickSpy = vi.spyOn(document.querySelector('button')!, 'click');

    await probeFieldValidation([{ locator: '#email', accessibleName: 'Email' }], 5);

    expect(submitSpy).not.toHaveBeenCalled();
    expect(btnClickSpy).not.toHaveBeenCalled();
  });

  it('detects a custom on-blur error message wired via aria-describedby', async () => {
    document.body.innerHTML = `
      <input id="name" required aria-describedby="name-err" />
      <span id="name-err"></span>`;
    document.getElementById('name')!.addEventListener('blur', () => {
      document.getElementById('name-err')!.textContent = 'Name is required';
    });
    const results = await probeFieldValidation([{ locator: '#name', accessibleName: 'Name' }], 5);
    expect(results[0]!.describedByText).toBe('Name is required');
  });
});
