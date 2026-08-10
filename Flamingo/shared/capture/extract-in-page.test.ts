// @vitest-environment happy-dom
//
// extractRawControlsInPage is the ONE extraction algorithm shared by the
// runner (called by reference through Playwright's page.evaluate) and the
// extension's content script (called directly, already in-page). These tests
// exercise it the same way the extension will: run it directly against a
// happy-dom document. The shadow-DOM/iframe recursion tests are the actual
// new capability this file adds over the pre-existing runner-only version.

import { describe, it, expect, beforeEach } from 'vitest';
import { extractRawControlsInPage, extractFormMetaInPage } from './extract-in-page.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('extractRawControlsInPage — plain document (parity with the pre-existing runner behavior)', () => {
  it('captures a labelled text input', () => {
    document.body.innerHTML = `
      <form>
        <label for="pol">Port of Loading</label>
        <input id="pol" />
        <button type="submit">Save</button>
      </form>
    `;
    const controls = extractRawControlsInPage();
    const pol = controls.find((c) => c.domId === 'pol');
    expect(pol).toBeDefined();
    expect(pol?.accessibleName).toBe('Port of Loading');
    expect(pol?.locator).toBe('getByLabel:Port of Loading');
  });

  it('never captures a submit/reset/hidden input as a fillable field', () => {
    document.body.innerHTML = `
      <form>
        <input type="hidden" name="csrf" value="abc" />
        <input type="submit" value="Save" />
        <input type="reset" value="Clear" />
        <label for="name">Name</label><input id="name" />
      </form>
    `;
    const controls = extractRawControlsInPage();
    expect(controls.some((c) => c.type === 'hidden' || c.type === 'submit' || c.type === 'reset')).toBe(false);
    expect(controls.some((c) => c.domId === 'name')).toBe(true);
  });

  it('never captures a password value in the clear', () => {
    document.body.innerHTML = `<label for="pw">Password</label><input id="pw" type="password" value="hunter2" />`;
    const controls = extractRawControlsInPage();
    expect(controls.find((c) => c.domId === 'pw')?.value).toBeUndefined();
  });

  it('clusters a native radio group by shared name into one control with options', () => {
    document.body.innerHTML = `
      <div>Gender</div>
      <label><input type="radio" name="gender" value="m" checked /> Male</label>
      <label><input type="radio" name="gender" value="f" /> Female</label>
    `;
    const controls = extractRawControlsInPage();
    const group = controls.find((c) => c.role === 'radiogroup');
    expect(group).toBeDefined();
    expect(group?.options).toEqual(['Male', 'Female']);
    expect(group?.value).toBe('Male');
    // The two individual radios must not ALSO appear as separate fields.
    expect(controls.filter((c) => c.type === 'radio')).toHaveLength(0);
  });

  it('reads options from a native datalist', () => {
    document.body.innerHTML = `
      <label for="city">City</label>
      <input id="city" list="cities" />
      <datalist id="cities"><option value="Mumbai"></option><option value="Chennai"></option></datalist>
    `;
    const controls = extractRawControlsInPage();
    expect(controls.find((c) => c.domId === 'city')?.options).toEqual(['Mumbai', 'Chennai']);
  });
});

describe('extractRawControlsInPage — open shadow DOM recursion (new capability)', () => {
  it('captures a field rendered inside an open shadow root', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<label for="qty">Quantity</label><input id="qty" />`;

    const controls = extractRawControlsInPage();
    expect(controls.find((c) => c.domId === 'qty')?.accessibleName).toBe('Quantity');
  });

  it('recurses into a shadow root nested inside another shadow root', () => {
    const outerHost = document.createElement('div');
    document.body.appendChild(outerHost);
    const outerShadow = outerHost.attachShadow({ mode: 'open' });
    const innerHost = document.createElement('div');
    outerShadow.appendChild(innerHost);
    const innerShadow = innerHost.attachShadow({ mode: 'open' });
    innerShadow.innerHTML = `<label for="deep">Deep Field</label><input id="deep" />`;

    const controls = extractRawControlsInPage();
    expect(controls.find((c) => c.domId === 'deep')).toBeDefined();
  });

  it('does not throw on a closed shadow root — silently unreachable, per browser spec', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    host.attachShadow({ mode: 'closed' }).innerHTML = `<input id="secret" />`;

    expect(() => extractRawControlsInPage()).not.toThrow();
    expect(extractRawControlsInPage().some((c) => c.domId === 'secret')).toBe(false);
  });
});

describe('extractRawControlsInPage — same-origin iframe recursion (new capability)', () => {
  it('captures a field rendered inside a same-origin iframe', () => {
    const iframe = document.createElement('iframe');
    document.body.appendChild(iframe);
    const doc = iframe.contentDocument!;
    doc.body.innerHTML = `<label for="inner">Inner Field</label><input id="inner" />`;

    const controls = extractRawControlsInPage();
    expect(controls.find((c) => c.domId === 'inner')?.accessibleName).toBe('Inner Field');
  });

  it('merges fields from the main document AND an iframe in one pass', () => {
    document.body.innerHTML = `<label for="outer">Outer Field</label><input id="outer" />`;
    const iframe = document.createElement('iframe');
    document.body.appendChild(iframe);
    iframe.contentDocument!.body.innerHTML = `<label for="inner">Inner Field</label><input id="inner" />`;

    const controls = extractRawControlsInPage();
    expect(controls.map((c) => c.domId)).toEqual(expect.arrayContaining(['outer', 'inner']));
  });
});

describe('extractFormMetaInPage', () => {
  it('reports the submit button name and heading', () => {
    document.body.innerHTML = `<h2>Enquiry</h2><form><button type="submit">Save</button></form>`;
    expect(extractFormMetaInPage()).toEqual({ submitName: 'Save', heading: 'Enquiry' });
  });
});
