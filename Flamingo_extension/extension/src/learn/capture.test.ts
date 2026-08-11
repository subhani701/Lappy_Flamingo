import { describe, it, expect, beforeEach } from 'vitest';
import { markVisible } from '../runtime/test-helpers.js';
import { captureRawControls, captureFormMeta, discoverTriggers } from './capture.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('captureRawControls — shadow DOM reach', () => {
  it('captures a plain light-DOM input (baseline)', () => {
    document.body.innerHTML = `<div class="field"><label>Weight</label><input id="w" /></div>`;
    markVisible(document.getElementById('w')!);
    const controls = captureRawControls();
    expect(controls.some((c) => c.domId === 'w')).toBe(true);
  });

  it('captures an input that lives inside an open shadow root', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<div class="field"><label>Weight</label><input id="hidden-input" /></div>`;
    markVisible(root.getElementById('hidden-input')!);
    const controls = captureRawControls();
    expect(controls.some((c) => c.domId === 'hidden-input')).toBe(true);
  });

  it('never captures anything inside a closed shadow root (out of reach by design)', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<input id="closed-input" />`;
    const controls = captureRawControls();
    expect(controls.some((c) => c.domId === 'closed-input')).toBe(false);
  });
});

// A native <input list="..."> field has an implicit ARIA-in-HTML combobox
// role with NO attributes required at all — a previously totally unhandled
// case (zero references to "datalist" anywhere in this codebase). Its
// suggestions are captured for potential future use (e.g. dry-run value
// generation); it is still classified/driven as a plain text field, since a
// native datalist's popup is browser/OS chrome, not a DOM tree a click could
// ever land on — see shared/form-model.ts's classifyControl for the full
// rationale.
describe('captureRawControls — native datalist-backed field', () => {
  it('captures the linked <datalist>\'s options', () => {
    document.body.innerHTML = `
      <div>
        <label>City</label>
        <input id="city" list="cities" />
        <datalist id="cities">
          <option value="Mumbai"></option>
          <option value="Chennai"></option>
        </datalist>
      </div>`;
    markVisible(document.getElementById('city')!);
    const controls = captureRawControls();
    const city = controls.find((c) => c.domId === 'city');
    expect(city?.options).toEqual(['Mumbai', 'Chennai']);
  });

  it('captures no options when the list attribute references nothing', () => {
    document.body.innerHTML = `<div><label>City</label><input id="city" list="missing" /></div>`;
    markVisible(document.getElementById('city')!);
    const controls = captureRawControls();
    expect(controls.find((c) => c.domId === 'city')?.options).toBeUndefined();
  });
});

describe('captureRawControls — token-tray multi-select detection (SAPUI5 MultiComboBox shape)', () => {
  it('flags an input beside a role="listbox" tray whose class names it as a tokenizer', () => {
    document.body.innerHTML = `
      <div class="sapMMultiComboBox">
        <div role="listbox" class="sapMTokenizer"><div>Existing Tag</div></div>
        <input id="cats" placeholder="Add category" />
      </div>`;
    markVisible(document.getElementById('cats')!);
    const controls = captureRawControls();
    const captured = controls.find((c) => c.domId === 'cats');
    expect(captured?.tokenTrayContainer).toBe(true);
  });

  it('does NOT flag an ordinary combobox whose open dropdown happens to carry role="listbox" (no token-named class)', () => {
    document.body.innerHTML = `
      <div class="my-combobox">
        <div role="listbox" class="options-panel"><div>Option A</div></div>
        <input id="country" placeholder="Country" />
      </div>`;
    markVisible(document.getElementById('country')!);
    const controls = captureRawControls();
    const captured = controls.find((c) => c.domId === 'country');
    expect(captured?.tokenTrayContainer).toBeUndefined();
  });

  it('does not flag a plain input with no listbox nearby at all', () => {
    document.body.innerHTML = `<div><label>Name</label><input id="name" /></div>`;
    markVisible(document.getElementById('name')!);
    const controls = captureRawControls();
    expect(controls.find((c) => c.domId === 'name')?.tokenTrayContainer).toBeUndefined();
  });
});

describe('captureRawControls — never captures a password field\'s live value', () => {
  it('omits `value` for type="password", even when the field is prefilled (autofill / a saved login)', () => {
    document.body.innerHTML = `<div class="field"><label>SAP Password</label><input id="pw" type="password" /></div>`;
    const input = document.getElementById('pw') as HTMLInputElement;
    input.value = 'super-secret-credential';
    markVisible(input);
    const controls = captureRawControls();
    const captured = controls.find((c) => c.domId === 'pw');
    expect(captured).toBeDefined();
    expect(captured?.value).toBeUndefined();
  });

  it('still captures `value` normally for a non-password text field (regression guard)', () => {
    document.body.innerHTML = `<div class="field"><label>System Name</label><input id="sysname" type="text" /></div>`;
    const input = document.getElementById('sysname') as HTMLInputElement;
    input.value = 'Development System';
    markVisible(input);
    const controls = captureRawControls();
    const captured = controls.find((c) => c.domId === 'sysname');
    expect(captured?.value).toBe('Development System');
  });
});

describe('captureRawControls — OTP / split-code group clustering', () => {
  it('collapses a run of >=3 maxlength=1 boxes into one otp-group composite control', () => {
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
    ['b1', 'b2', 'b3', 'b4'].forEach((id) => markVisible(document.getElementById(id)!));

    const controls = captureRawControls();
    const otp = controls.find((c) => c.composite === 'otp-group');
    expect(otp).toBeDefined();
    expect(otp?.accessibleName).toBe('Verification Code');

    // Each individual box is claimed by the cluster — never ALSO captured as
    // its own separate 'text' control (that would double-bind one column).
    expect(controls.filter((c) => c.domId === 'b1' || c.domId === 'b2' || c.domId === 'b3' || c.domId === 'b4')).toHaveLength(0);
  });

  it('does NOT cluster fewer than 3 maxlength=1 boxes — each stays its own plain control', () => {
    document.body.innerHTML = `
      <div>
        <label>Extension</label>
        <input maxlength="1" id="ext1" />
        <input maxlength="1" id="ext2" />
      </div>`;
    ['ext1', 'ext2'].forEach((id) => markVisible(document.getElementById(id)!));

    const controls = captureRawControls();
    expect(controls.some((c) => c.composite === 'otp-group')).toBe(false);
  });

  it('also recognises autocomplete="one-time-code" boxes', () => {
    document.body.innerHTML = `
      <div>
        <label>Code</label>
        <div>
          <input autocomplete="one-time-code" id="c1" />
          <input autocomplete="one-time-code" id="c2" />
          <input autocomplete="one-time-code" id="c3" />
        </div>
      </div>`;
    ['c1', 'c2', 'c3'].forEach((id) => markVisible(document.getElementById(id)!));

    const controls = captureRawControls();
    expect(controls.some((c) => c.composite === 'otp-group')).toBe(true);
  });
});

// Native <input type="radio"> sharing a `name` attribute is the ACTUAL HTML
// grouping mechanism for "one of N" — the fix for a real gap: previously each
// radio was captured as its own INDEPENDENT field ("Male"/"Female" as two
// separate record columns) instead of one "Gender" field with two options,
// unlike custom div/button-styled option pickers which WERE already
// collapsed into one composite control.
describe('captureRawControls — native radio-group clustering', () => {
  it('collapses radios sharing a name attribute into one button-group composite control, options from their labels', () => {
    document.body.innerHTML = `
      <div>
        <span>Gender</span>
        <label><input type="radio" name="gender" id="male" /> Male</label>
        <label><input type="radio" name="gender" id="female" checked /> Female</label>
      </div>`;
    for (const el of document.querySelectorAll('input,label')) markVisible(el);

    const controls = captureRawControls();
    const group = controls.find((c) => c.composite === 'button-group' && c.accessibleName === 'Gender');
    expect(group).toBeDefined();
    expect(group?.options?.sort()).toEqual(['Female', 'Male']);
    expect(group?.value).toBe('Female');
  });

  it('never leaks the individual radios as separate flat fields once clustered', () => {
    document.body.innerHTML = `
      <div>
        <span>Gender</span>
        <label><input type="radio" name="gender" id="male" /> Male</label>
        <label><input type="radio" name="gender" id="female" /> Female</label>
      </div>`;
    for (const el of document.querySelectorAll('input,label')) markVisible(el);

    const controls = captureRawControls();
    expect(controls.some((c) => c.domId === 'male' || c.domId === 'female')).toBe(false);
  });

  it('does NOT cluster a lone radio with no name-sharing sibling — falls through to the normal per-field path', () => {
    document.body.innerHTML = `<div><label>Agree</label><input type="radio" id="agree" name="solo" /></div>`;
    markVisible(document.getElementById('agree')!);
    const controls = captureRawControls();
    expect(controls.some((c) => c.composite === 'button-group')).toBe(false);
    expect(controls.some((c) => c.domId === 'agree')).toBe(true);
  });

  it('does not cluster radios with no shared name attribute at all', () => {
    document.body.innerHTML = `
      <div>
        <label><input type="radio" id="a" /> A</label>
        <label><input type="radio" id="b" /> B</label>
      </div>`;
    for (const el of document.querySelectorAll('input,label')) markVisible(el);
    const controls = captureRawControls();
    expect(controls.some((c) => c.composite === 'button-group')).toBe(false);
  });

  it('supports more than one independent radio group on the same page', () => {
    document.body.innerHTML = `
      <div>
        <span>Gender</span>
        <label><input type="radio" name="gender" id="male" /> Male</label>
        <label><input type="radio" name="gender" id="female" /> Female</label>
      </div>
      <div>
        <span>Shipment Mode</span>
        <label><input type="radio" name="mode" id="sea" /> Sea</label>
        <label><input type="radio" name="mode" id="air" /> Air</label>
      </div>`;
    for (const el of document.querySelectorAll('input,label')) markVisible(el);

    const controls = captureRawControls();
    const groups = controls.filter((c) => c.composite === 'button-group');
    expect(groups).toHaveLength(2);
    expect(groups.map((g) => g.accessibleName).sort()).toEqual(['Gender', 'Shipment Mode']);
  });
});

// A native <input type="submit"/"button"> renders its visible name from the
// `value` attribute, not textContent (it's a void element) — the runtime
// already resolves such a button via by-role.ts's ROLE_SELECTORS.button;
// capture-time detection must recognise the same set, or a plain-HTML form
// whose Save control is an <input> gets no submitName at all.
describe('captureFormMeta — input[type=submit/button] as the submit control', () => {
  it('reads the submitName from an input[type=submit]\'s value attribute', () => {
    document.body.innerHTML = `<form><input type="submit" id="save" value="Save" /></form>`;
    markVisible(document.getElementById('save')!);
    expect(captureFormMeta().submitName).toBe('Save');
  });

  it('still prefers a real <button> when both exist', () => {
    document.body.innerHTML = `<form><button id="btn">Submit</button></form>`;
    markVisible(document.getElementById('btn')!);
    expect(captureFormMeta().submitName).toBe('Submit');
  });

  it('scopes the form root to the input[type=submit]\'s ancestor heading, same as for a <button>', () => {
    document.body.innerHTML = `
      <div id="unrelated"><h2>Other Page Content</h2></div>
      <div id="form-card">
        <h2>Enquiry</h2>
        <label>Consignee</label><input id="consignee" />
        <input type="submit" id="save" value="Save" />
      </div>`;
    markVisible(document.getElementById('save')!);
    markVisible(document.getElementById('consignee')!);
    expect(captureFormMeta().heading).toBe('Enquiry');
  });
});

describe('captureRawControls — never captures non-field input types as fillable fields', () => {
  it('excludes input[type=submit/button/reset/image] — buttons, not fields', () => {
    document.body.innerHTML = `
      <div>
        <label>Name</label><input id="name" />
        <input type="submit" id="s" value="Save" />
        <input type="button" id="b" value="Cancel" />
        <input type="reset" id="r" value="Reset" />
        <input type="image" id="i" src="go.png" alt="Go" />
      </div>`;
    for (const id of ['name', 's', 'b', 'r', 'i']) markVisible(document.getElementById(id)!);

    const controls = captureRawControls();
    expect(controls.some((c) => c.domId === 'name')).toBe(true);
    expect(controls.some((c) => ['s', 'b', 'r', 'i'].includes(c.domId ?? ''))).toBe(false);
  });

  it('never captures a password field\'s live value', () => {
    document.body.innerHTML = `<div><label>Password</label><input type="password" id="pw" value="hunter2" /></div>`;
    markVisible(document.getElementById('pw')!);
    const controls = captureRawControls();
    const pw = controls.find((c) => c.domId === 'pw');
    expect(pw?.value).toBeUndefined();
  });

  it('never captures a credential value even when a "show password" toggle has flipped type to "text" — the TOCTOU case', () => {
    // autocomplete="current-password" survives the toggle even though type no longer does.
    document.body.innerHTML = `<div><label>Password</label><input type="text" autocomplete="current-password" id="pw" value="hunter2" /></div>`;
    markVisible(document.getElementById('pw')!);
    const controls = captureRawControls();
    const pw = controls.find((c) => c.domId === 'pw');
    expect(pw?.value).toBeUndefined();
  });

  it('still captures an ordinary text field\'s value normally', () => {
    document.body.innerHTML = `<div><label>Name</label><input id="name" value="Acme Corp" /></div>`;
    markVisible(document.getElementById('name')!);
    const controls = captureRawControls();
    expect(controls.find((c) => c.domId === 'name')?.value).toBe('Acme Corp');
  });

  it('excludes input[type=hidden] explicitly, not just via the visibility check', () => {
    document.body.innerHTML = `<div><label>Name</label><input id="name" /><input type="hidden" id="h" value="secret-token" /></div>`;
    markVisible(document.getElementById('name')!);
    // Force it "visible" per the visible() helper, to prove the exclusion is
    // an explicit type check — not merely relying on the default
    // input[type=hidden]{display:none} UA rule making getClientRects() empty.
    markVisible(document.getElementById('h')!);

    const controls = captureRawControls();
    expect(controls.some((c) => c.domId === 'h')).toBe(false);
  });
});

// A real, confirmed bug (found from a live trace): a Radix-style checkbox
// renders a real, visible, styled `role="checkbox"` control PLUS a native
// "bubble" `<input type="checkbox">` kept only to sync hidden native form
// state, explicitly marked aria-hidden="true" by the library itself. That
// bubble input still has a layout box (it's hidden via opacity/transform,
// not display:none), so the visible() check alone let it through; with no
// real <label> of its own it fell back to proximity/section fusion and came
// out as a phantom field with a garbage name (e.g. "Phone Numbers Phone")
// whose locator could never resolve to anything real at fill time.
describe('captureRawControls — excludes aria-hidden "bubble" inputs (Radix-style hidden native companion)', () => {
  it('captures the real, visible checkbox but never its aria-hidden bubble sibling', () => {
    document.body.innerHTML = `
      <div>
        <section>Phone Numbers</section>
        <button role="checkbox" id="whatsapp-visible" aria-label="WhatsApp"></button>
        <input type="checkbox" id="whatsapp-bubble" aria-hidden="true" tabindex="-1" style="opacity:0" />
      </div>`;
    markVisible(document.getElementById('whatsapp-visible')!);
    markVisible(document.getElementById('whatsapp-bubble')!); // has a layout box despite being hidden — the exact shape that slipped through before

    const controls = captureRawControls();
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
    for (const id of ['sea-bubble', 'air-bubble']) markVisible(document.getElementById(id)!);

    const controls = captureRawControls();
    expect(controls.some((c) => c.domId === 'sea-bubble' || c.domId === 'air-bubble')).toBe(false);
    expect(controls.some((c) => c.composite === 'button-group' && c.accessibleName === 'Shipment Mode')).toBe(false);
  });
});

describe('captureRawControls — category D honest labeling (canvas / dropzones)', () => {
  it('captures a signature/drawing canvas so it shows up as an honest, specific pending entry', () => {
    document.body.innerHTML = `<div><label>Signature</label><canvas id="sig" width="300" height="100"></canvas></div>`;
    markVisible(document.getElementById('sig')!);
    const controls = captureRawControls();
    expect(controls.some((c) => c.tag === 'canvas')).toBe(true);
  });

  it('captures a drag-and-drop-only dropzone by its visible wording', () => {
    document.body.innerHTML = `<div id="dz">Drag and drop files here to upload</div>`;
    markVisible(document.getElementById('dz')!);
    const controls = captureRawControls();
    expect(controls.some((c) => c.dropzoneHint === true)).toBe(true);
  });

  it('does NOT flag a dropzone wrapper that already contains a real file input (that gets the normal file-upload path instead)', () => {
    document.body.innerHTML = `<div id="dz">Drag and drop files here<input type="file" id="f" /></div>`;
    markVisible(document.getElementById('dz')!);
    markVisible(document.getElementById('f')!);
    const controls = captureRawControls();
    expect(controls.some((c) => c.dropzoneHint === true)).toBe(false);
    expect(controls.some((c) => c.type === 'file')).toBe(true);
  });

  it('never flags ordinary page text that has nothing to do with file upload', () => {
    document.body.innerHTML = `<div id="ordinary">Please review your details before submitting.</div>`;
    markVisible(document.getElementById('ordinary')!);
    const controls = captureRawControls();
    expect(controls.some((c) => c.dropzoneHint === true)).toBe(false);
  });
});

describe('discoverTriggers — shadow DOM reach', () => {
  it('finds a reveal-affordance button that lives inside an open shadow root', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<button id="add-email">+ Add Email</button>`;
    const btn = root.getElementById('add-email')!;
    markVisible(btn);
    const { triggers } = discoverTriggers();
    expect(triggers.some((t) => t.kind === 'add-row')).toBe(true);
  });
});

// aria-expanded="false" was previously excluded from the generic button
// probe ENTIRELY (any aria-expanded at all, not just "true") — meaning a
// plain accordion/disclosure button ("Additional Information") was never
// explored. Fixed narrowly: allow aria-expanded="false" through UNLESS the
// element is combobox-shaped (already handled elsewhere, and re-probing it
// here would be redundant). aria-expanded="true" (already open) and anything
// inside a [role="tablist"] (the "Home button closed the form"-class risk —
// see CHROME_ANCESTOR) remain excluded, deliberately, pending live evidence.
describe('discoverTriggers — accordion/disclosure buttons (aria-expanded)', () => {
  it('discovers a collapsed accordion button (aria-expanded="false")', () => {
    document.body.innerHTML = `<button id="acc" type="button" aria-expanded="false">Additional Information</button>`;
    markVisible(document.getElementById('acc')!);
    const { triggers } = discoverTriggers();
    expect(triggers.some((t) => t.label === 'Additional Information')).toBe(true);
  });

  it('does not re-probe an already-open one (aria-expanded="true")', () => {
    document.body.innerHTML = `<button id="acc" type="button" aria-expanded="true">Additional Information</button>`;
    markVisible(document.getElementById('acc')!);
    const { triggers } = discoverTriggers();
    expect(triggers.some((t) => t.label === 'Additional Information')).toBe(false);
  });

  it('does not probe a combobox-shaped aria-expanded="false" trigger (handled elsewhere, avoids a redundant/riskier re-probe)', () => {
    document.body.innerHTML = `<button id="cb" type="button" role="combobox" aria-expanded="false">Country</button>`;
    markVisible(document.getElementById('cb')!);
    const { triggers } = discoverTriggers();
    expect(triggers.some((t) => t.label === 'Country')).toBe(false);
  });

  it('still excludes an accordion-shaped button inside a [role="tablist"] — the "Home button closed the form" risk class', () => {
    document.body.innerHTML = `<div role="tablist"><button id="tab1" type="button" aria-expanded="false">Details</button></div>`;
    markVisible(document.getElementById('tab1')!);
    const { triggers } = discoverTriggers();
    expect(triggers.some((t) => t.label === 'Details')).toBe(false);
  });
});

// The i18n structural safety layer (shared/button-safety.ts) is the fix for a
// real gap: a translated "Enviar"/"Отправить" submit button matched none of
// the (English-only) word lists, so it was silently eligible for the generic
// exploration prober — clicking a real submit during design-time exploration.
// These tests exercise the wiring end-to-end through discoverTriggers(),
// not just the pure structuralSafety() function in isolation.
describe('discoverTriggers — language-independent structural safety', () => {
  it('excludes an untyped <button> inside a <form> even with a non-English label — HTML defaults it to submit', () => {
    document.body.innerHTML = `<form><button id="btn">Enviar</button></form>`;
    const btn = document.getElementById('btn')!;
    markVisible(btn);
    const { triggers, excluded } = discoverTriggers();
    expect(triggers.some((t) => t.label === 'Enviar')).toBe(false);
    expect(excluded.some((e) => e.label === 'Enviar' && /submit/i.test(e.reason))).toBe(true);
  });

  it('excludes a native type="submit" button even with a non-English label', () => {
    document.body.innerHTML = `<button id="btn" type="submit">Отправить</button>`;
    const btn = document.getElementById('btn')!;
    markVisible(btn);
    const { triggers, excluded } = discoverTriggers();
    expect(triggers.some((t) => t.label === 'Отправить')).toBe(false);
    expect(excluded.some((e) => e.label === 'Отправить')).toBe(true);
  });

  it('still probes an ordinary, explicitly-typed, non-English button with no submit signal at all', () => {
    document.body.innerHTML = `<button id="btn" type="button">Mostrar Avanzado</button>`;
    const btn = document.getElementById('btn')!;
    markVisible(btn);
    const { triggers, excluded } = discoverTriggers();
    expect(triggers.some((t) => t.label === 'Mostrar Avanzado')).toBe(true);
    expect(excluded.some((e) => e.label === 'Mostrar Avanzado')).toBe(false);
  });

  it('excludes the last of a small (<=3) action-button row even when none of the labels are English destructive words', () => {
    document.body.innerHTML = `
      <div id="row">
        <button type="button">Uno</button>
        <button type="button">Dos</button>
      </div>`;
    const row = document.getElementById('row')!;
    for (const b of Array.from(row.children)) markVisible(b);
    const { triggers, excluded } = discoverTriggers();
    // "Uno" (first of the pair) is a normal reveal-toggle; "Dos" (last of the
    // pair) is treated with heightened suspicion as the likely primary action.
    expect(triggers.some((t) => t.label === 'Uno')).toBe(true);
    expect(excluded.some((e) => e.label === 'Dos')).toBe(true);
  });

  it('still catches an English destructive word via the legacy word-list backstop', () => {
    document.body.innerHTML = `<button id="btn" type="button">Delete</button>`;
    const btn = document.getElementById('btn')!;
    markVisible(btn);
    const { triggers, excluded } = discoverTriggers();
    expect(triggers.some((t) => t.label === 'Delete')).toBe(false);
    expect(excluded.some((e) => e.label === 'Delete')).toBe(true);
  });
});
