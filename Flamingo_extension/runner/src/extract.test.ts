// @vitest-environment jsdom
//
// jsdom test harness for extract.ts's in-page capture routines
// (captureRawControlsInPage, captureFormMetaInPage, detectRepeatGroupsInPage).
//
// Why this works at all: these three functions are plain, named, exported,
// SELF-CONTAINED functions (no closure over anything outside their own body)
// — the exact same shape page.evaluate() needs to serialize them into a real
// browser. That's what makes them callable directly here, against a jsdom
// document, with zero Playwright/browser involved. Every test below exercises
// the REAL function extract.ts hands to page.evaluate — not a re-implementation
// or a transcription copied into the test file.
//
// Scoped to jsdom via the docblock above rather than a repo-wide
// vitest.config.ts change — every other runner test is pure Node-side logic
// (locator-ladder, coverage, form-model, ...) and has no reason to pay for a
// DOM environment.

import { describe, it, expect, beforeEach } from 'vitest';
import { captureRawControlsInPage, captureFormMetaInPage, detectRepeatGroupsInPage } from './extract.js';

// jsdom has no layout engine — every element's getClientRects()/
// getBoundingClientRect() reports zero-size, empty results by default, and
// this file's visible() gate (`getClientRects().length > 0`) depends on it.
// Mirrors extension/src/runtime/test-helpers.ts's markVisible (duplicated,
// not imported — runner has no dependency on the extension package).
function markVisible(el: Element, rect: Partial<DOMRect> = {}): void {
  const full: DOMRect = {
    x: 0, y: 0, width: 100, height: 20, top: 0, left: 0, right: 100, bottom: 20,
    toJSON() { return this; },
    ...rect,
  };
  Object.defineProperty(el, 'getBoundingClientRect', { value: () => full, configurable: true });
  Object.defineProperty(el, 'getClientRects', { value: () => [full] as unknown as DOMRectList, configurable: true });
}
function markAllVisible(root: ParentNode): void {
  for (const el of Array.from(root.querySelectorAll('*'))) markVisible(el);
}

beforeEach(() => {
  document.body.innerHTML = '';
  // jsdom has no global CSS.escape — same simplified stand-in as the
  // extension's vitest.setup.ts, good enough for the simple test ids used here.
  if (typeof globalThis.CSS === 'undefined') {
    (globalThis as unknown as { CSS: { escape(v: string): string } }).CSS = {
      escape: (v: string) => String(v).replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`),
    };
  }
});

describe('captureRawControlsInPage — basic field capture', () => {
  it('captures a plain labelled input', () => {
    document.body.innerHTML = `<div><label>Weight</label><input id="w" /></div>`;
    markAllVisible(document.body);
    const controls = captureRawControlsInPage();
    expect(controls.some((c) => c.domId === 'w')).toBe(true);
  });

  it('excludes a non-visible input entirely', () => {
    document.body.innerHTML = `<div><label>Weight</label><input id="w" /></div>`;
    // deliberately NOT marked visible
    const controls = captureRawControlsInPage();
    expect(controls.some((c) => c.domId === 'w')).toBe(false);
  });
});

describe('captureRawControlsInPage — credential redaction', () => {
  it('never captures a type="password" field\'s live value', () => {
    document.body.innerHTML = `<div><label>Password</label><input type="password" id="pw" value="hunter2" /></div>`;
    markAllVisible(document.body);
    const controls = captureRawControlsInPage();
    expect(controls.find((c) => c.domId === 'pw')?.value).toBeUndefined();
  });

  it('never captures a credential value even when a "show password" toggle flipped type to "text" — the TOCTOU case', () => {
    document.body.innerHTML = `<div><label>Password</label><input type="text" autocomplete="current-password" id="pw" value="hunter2" /></div>`;
    markAllVisible(document.body);
    const controls = captureRawControlsInPage();
    expect(controls.find((c) => c.domId === 'pw')?.value).toBeUndefined();
  });

  it('still captures value normally for an ordinary text field (regression guard)', () => {
    document.body.innerHTML = `<div><label>System Name</label><input type="text" id="sysname" value="Development System" /></div>`;
    markAllVisible(document.body);
    const controls = captureRawControlsInPage();
    expect(controls.find((c) => c.domId === 'sysname')?.value).toBe('Development System');
  });
});

describe('captureRawControlsInPage — NON_FIELD_INPUT_TYPES exclusion', () => {
  it('never captures a submit/button/reset/image/hidden input as a fillable field', () => {
    document.body.innerHTML = `
      <form>
        <input type="submit" id="s1" value="Save" />
        <input type="button" id="s2" value="Cancel" />
        <input type="reset" id="s3" value="Reset" />
        <input type="image" id="s4" src="x.png" />
        <input type="hidden" id="s5" value="secret-token" />
        <label>Name</label><input type="text" id="real" />
      </form>`;
    markAllVisible(document.body);
    const controls = captureRawControlsInPage();
    for (const id of ['s1', 's2', 's3', 's4', 's5']) {
      expect(controls.some((c) => c.domId === id)).toBe(false);
    }
    expect(controls.some((c) => c.domId === 'real')).toBe(true);
  });
});

// A real, confirmed bug (found from a live trace): a Radix-style checkbox
// renders a real, visible, styled `role="checkbox"` control PLUS a native
// "bubble" `<input type="checkbox">` kept only to sync hidden native form
// state, explicitly marked aria-hidden="true" by the library itself. That
// bubble input still has a layout box (hidden via opacity/transform, not
// display:none), so visible() alone let it through; with no real <label> it
// fell back to proximity/section fusion and came out as a phantom field
// with a garbage name whose locator could never resolve at fill time.
describe('captureRawControlsInPage — excludes aria-hidden "bubble" inputs (Radix-style hidden native companion)', () => {
  it('captures the real, visible checkbox but never its aria-hidden bubble sibling', () => {
    document.body.innerHTML = `
      <div>
        <section>Phone Numbers</section>
        <button role="checkbox" id="whatsapp-visible" aria-label="WhatsApp"></button>
        <input type="checkbox" id="whatsapp-bubble" aria-hidden="true" tabindex="-1" style="opacity:0" />
      </div>`;
    markAllVisible(document.body);
    const controls = captureRawControlsInPage();
    expect(controls.some((c) => c.domId === 'whatsapp-visible' && c.accessibleName === 'WhatsApp')).toBe(true);
    expect(controls.some((c) => c.domId === 'whatsapp-bubble')).toBe(false);
  });

  it('excludes an aria-hidden radio the same way, before it can be clustered into a phantom group', () => {
    document.body.innerHTML = `
      <div>
        <span>Shipment Mode</span>
        <input type="radio" name="mode" id="sea-bubble" aria-hidden="true" tabindex="-1" />
        <input type="radio" name="mode" id="air-bubble" aria-hidden="true" tabindex="-1" />
      </div>`;
    markAllVisible(document.body);
    const controls = captureRawControlsInPage();
    expect(controls.some((c) => c.domId === 'sea-bubble' || c.domId === 'air-bubble')).toBe(false);
    expect(controls.some((c) => c.composite === 'button-group' && c.accessibleName === 'Shipment Mode')).toBe(false);
  });
});

describe('captureRawControlsInPage — expanded SELECTOR (contenteditable / aria-pressed / canvas)', () => {
  it('captures a contenteditable rich-text surface', () => {
    document.body.innerHTML = `<div><label>Notes</label><div contenteditable="true" id="notes"></div></div>`;
    markAllVisible(document.body);
    const controls = captureRawControlsInPage();
    expect(controls.find((c) => c.domId === 'notes')?.contentEditable).toBe(true);
  });

  it('captures an aria-pressed-only toggle button', () => {
    document.body.innerHTML = `<button id="fav" aria-pressed="false">Favorite</button>`;
    markAllVisible(document.body);
    const controls = captureRawControlsInPage();
    expect(controls.find((c) => c.domId === 'fav')?.ariaPressed).toBe(true);
  });

  it('captures a canvas element (honest unsupported signature, not silently dropped)', () => {
    document.body.innerHTML = `<div><label>Signature</label><canvas id="sig"></canvas></div>`;
    markAllVisible(document.body);
    const controls = captureRawControlsInPage();
    expect(controls.some((c) => c.domId === 'sig')).toBe(true);
  });
});

describe('captureRawControlsInPage — token-tray multi-select detection', () => {
  it('flags an input beside a role="listbox" tray whose class names it a tokenizer', () => {
    document.body.innerHTML = `
      <div class="sapMMultiComboBox">
        <div role="listbox" class="sapMTokenizer"><div>Existing Tag</div></div>
        <input id="cats" placeholder="Add category" />
      </div>`;
    markAllVisible(document.body);
    const controls = captureRawControlsInPage();
    expect(controls.find((c) => c.domId === 'cats')?.tokenTrayContainer).toBe(true);
  });

  it('does not flag an ordinary combobox whose open dropdown carries role="listbox" with no token-named class', () => {
    document.body.innerHTML = `
      <div class="my-combobox">
        <div role="listbox" class="options-panel"><div>Option A</div></div>
        <input id="country" placeholder="Country" />
      </div>`;
    markAllVisible(document.body);
    const controls = captureRawControlsInPage();
    expect(controls.find((c) => c.domId === 'country')?.tokenTrayContainer).toBeUndefined();
  });
});

describe('captureRawControlsInPage — segmented button-group clustering', () => {
  it('collapses >=3 short option buttons sharing a container into one button-group composite', () => {
    document.body.innerHTML = `
      <div>
        <span>Incoterms</span>
        <div id="options">
          <button>FCA</button>
          <button>CIF</button>
          <button aria-pressed="true">EXW</button>
        </div>
      </div>`;
    markAllVisible(document.body);
    const controls = captureRawControlsInPage();
    const group = controls.find((c) => c.composite === 'button-group' && c.accessibleName === 'Incoterms');
    expect(group).toBeDefined();
    expect(group?.options?.sort()).toEqual(['CIF', 'EXW', 'FCA']);
    expect(group?.value).toBe('EXW');
  });

  it('never clusters a native submit/reset button into a button-group\'s options', () => {
    document.body.innerHTML = `
      <form>
        <div>
          <span>Mode</span>
          <div id="options">
            <button type="button">Road</button>
            <button type="button">Air</button>
            <button type="button">Sea</button>
          </div>
        </div>
        <button type="submit">Submit</button>
      </form>`;
    markAllVisible(document.body);
    const controls = captureRawControlsInPage();
    const group = controls.find((c) => c.composite === 'button-group' && c.accessibleName === 'Mode');
    expect(group?.options).toEqual(['Road', 'Air', 'Sea']);
    expect(group?.options).not.toContain('Submit');
  });
});

describe('captureRawControlsInPage — native radio-group clustering', () => {
  it('collapses radios sharing a name attribute into one button-group composite, options from their labels', () => {
    document.body.innerHTML = `
      <div>
        <span>Gender</span>
        <label><input type="radio" name="gender" id="male" /> Male</label>
        <label><input type="radio" name="gender" id="female" checked /> Female</label>
      </div>`;
    markAllVisible(document.body);
    const controls = captureRawControlsInPage();
    const group = controls.find((c) => c.composite === 'button-group' && c.accessibleName === 'Gender');
    expect(group).toBeDefined();
    expect(group?.options?.sort()).toEqual(['Female', 'Male']);
    expect(group?.value).toBe('Female');
    // Each radio is claimed by the cluster — never ALSO captured as its own field.
    expect(controls.some((c) => c.domId === 'male' || c.domId === 'female')).toBe(false);
  });
});

describe('captureRawControlsInPage — OTP group clustering', () => {
  it('collapses >=3 maxlength=1 boxes into one otp-group composite', () => {
    document.body.innerHTML = `
      <div>
        <label>Verification Code</label>
        <div class="boxes">
          <input maxlength="1" id="b1" />
          <input maxlength="1" id="b2" />
          <input maxlength="1" id="b3" />
          <input maxlength="1" id="b4" />
        </div>
      </div>`;
    markAllVisible(document.body);
    const controls = captureRawControlsInPage();
    const otp = controls.find((c) => c.composite === 'otp-group');
    expect(otp).toBeDefined();
    expect(otp?.accessibleName).toBe('Verification Code');
    expect(controls.filter((c) => ['b1', 'b2', 'b3', 'b4'].includes(c.domId ?? ''))).toHaveLength(0);
  });

  it('does not cluster fewer than 3 boxes', () => {
    document.body.innerHTML = `
      <div><label>Ext</label><input maxlength="1" id="e1" /><input maxlength="1" id="e2" /></div>`;
    markAllVisible(document.body);
    const controls = captureRawControlsInPage();
    expect(controls.some((c) => c.composite === 'otp-group')).toBe(false);
  });
});

describe('captureRawControlsInPage — drag-and-drop dropzone hint', () => {
  it('recognises a dropzone with no real file input inside it', () => {
    document.body.innerHTML = `<div id="dz">Drag and drop files here</div>`;
    markAllVisible(document.body);
    const controls = captureRawControlsInPage();
    expect(controls.some((c) => c.dropzoneHint === true)).toBe(true);
  });

  it('does not flag a dropzone-worded div that already has a real file input (captured normally instead)', () => {
    document.body.innerHTML = `<div id="dz">Drag and drop files here<input type="file" id="f" /></div>`;
    markAllVisible(document.body);
    const controls = captureRawControlsInPage();
    expect(controls.some((c) => c.dropzoneHint === true)).toBe(false);
  });
});

describe('captureRawControlsInPage — repeat-group rows never double-classified as a fake tile-group', () => {
  it('a <table> whose rows also look like a 2-tile pointer-cursor group is claimed by the repeat-group pass, never emitted as a button-group', () => {
    document.body.innerHTML = `
      <table>
        <thead><tr><th>Status</th><th>System</th></tr></thead>
        <tbody>
          <tr><td><select><option>Active</option></select></td><td style="cursor:pointer">S4H</td></tr>
          <tr><td><select><option>Degraded</option></select></td><td style="cursor:pointer">ECC</td></tr>
        </tbody>
      </table>`;
    markAllVisible(document.body);
    const controls = captureRawControlsInPage();
    expect(controls.some((c) => c.composite === 'button-group')).toBe(false);
  });
});

describe('captureFormMetaInPage', () => {
  it('reads the heading and submit name from a <button>', () => {
    document.body.innerHTML = `<div><h2>Enquiry</h2><button>Submit</button></div>`;
    markAllVisible(document.body);
    const meta = captureFormMetaInPage();
    expect(meta.heading).toBe('Enquiry');
    expect(meta.submitName).toBe('Submit');
  });

  it('reads the submitName from an input[type=submit]\'s value attribute', () => {
    document.body.innerHTML = `<form><h2>Add SAP System</h2><input type="submit" value="Save" /></form>`;
    markAllVisible(document.body);
    expect(captureFormMetaInPage().submitName).toBe('Save');
  });
});

describe('detectRepeatGroupsInPage — <tr> anchor (SAP-style line items)', () => {
  function threeRowTable(): void {
    document.body.innerHTML = `
      <table>
        <thead><tr><th>Qty</th><th>Description</th></tr></thead>
        <tbody>
          <tr><td><label>Qty</label><input class="qty" value="10" /></td><td><label>Description</label><input class="desc" value="Steel pipes" /></td></tr>
          <tr><td><label>Qty</label><input class="qty" value="5" /></td><td><label>Description</label><input class="desc" value="Copper wire" /></td></tr>
          <tr><td><label>Qty</label><input class="qty" value="2" /></td><td><label>Description</label><input class="desc" value="Aluminum sheet" /></td></tr>
        </tbody>
      </table>`;
    markAllVisible(document.body);
  }

  it('recognises a 3-row table as one repeat group, with a rowLocator matching every current row', () => {
    threeRowTable();
    const groups = detectRepeatGroupsInPage();
    expect(groups).toHaveLength(1);
    expect(groups[0]!.rowCount).toBe(3);
    const rowSelector = groups[0]!.rowLocator.replace(/^css:/, '');
    expect(document.querySelectorAll(rowSelector)).toHaveLength(3);
  });

  it('builds a row-relative field template — no baked-in index, names from the table header', () => {
    threeRowTable();
    const [group] = detectRepeatGroupsInPage();
    const names = group!.fields.map((f) => f.accessibleName).sort();
    expect(names).toEqual(['Description', 'Qty']);
  });

  it('excludes a ragged last row (different shape) from the template — majority-shape voting', () => {
    threeRowTable();
    document.querySelector('tbody')!.insertAdjacentHTML('beforeend', `<tr><td colspan="2"><strong>Total: 17</strong></td></tr>`);
    markAllVisible(document.body);
    const [group] = detectRepeatGroupsInPage();
    expect(group!.rowCount).toBe(3);
  });

  it('requires at least 2 rows — a single row is not a repeat group', () => {
    document.body.innerHTML = `<table><tbody><tr><td><label>Qty</label><input /></td></tr></tbody></table>`;
    markAllVisible(document.body);
    expect(detectRepeatGroupsInPage()).toEqual([]);
  });
});

describe('detectRepeatGroupsInPage — [role="row"] anchor (non-table markup)', () => {
  it('recognises ARIA-grid-style rows clustered by common parent', () => {
    document.body.innerHTML = `
      <div role="grid">
        <div role="row"><label>Qty</label><input class="qty" /><label>Description</label><input class="desc" /></div>
        <div role="row"><label>Qty</label><input class="qty" /><label>Description</label><input class="desc" /></div>
      </div>`;
    markAllVisible(document.body);
    const groups = detectRepeatGroupsInPage();
    expect(groups).toHaveLength(1);
    expect(groups[0]!.rowCount).toBe(2);
  });
});

describe('detectRepeatGroupsInPage — data-row-* anchor', () => {
  it('recognises rows identified only by a data-row-id attribute', () => {
    document.body.innerHTML = `
      <div class="grid">
        <div data-row-id="0"><label>Qty</label><input class="qty" /></div>
        <div data-row-id="1"><label>Qty</label><input class="qty" /></div>
      </div>`;
    markAllVisible(document.body);
    expect(detectRepeatGroupsInPage()).toHaveLength(1);
  });
});
