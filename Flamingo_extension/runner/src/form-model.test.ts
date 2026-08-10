import { describe, it, expect } from 'vitest';
import { classifyControl, type RawControl } from '../../shared/form-model.js';

const base = (over: Partial<RawControl>): RawControl => ({ tag: 'input', accessibleName: 'X', locator: 'getByLabel:X', ...over });

describe('classifyControl (deterministic widget intelligence)', () => {
  it('plain text input → fill/native', () => {
    const c = classifyControl(base({ tag: 'input', type: 'text', accessibleName: 'Email' }));
    expect(c.widgetClass).toBe('text');
    expect(c.strategy).toMatchObject({ action: 'fill', inputTier: 'native', supported: true });
  });

  it('tel input carries phone-normalize verify (mask/country-code tolerant)', () => {
    const c = classifyControl(base({ tag: 'input', type: 'tel', accessibleName: 'Phone' }));
    expect(c.strategy.verify).toEqual({ readBack: 'value', match: 'contains', normalize: 'phone' });
  });

  it('checkbox → check', () => {
    expect(classifyControl(base({ tag: 'input', type: 'checkbox', accessibleName: 'Insurance' })).strategy.action).toBe('check');
    expect(classifyControl(base({ tag: 'div', role: 'switch', accessibleName: 'Ai' })).widgetClass).toBe('checkbox');
  });

  it('native select → select', () => {
    const c = classifyControl(base({ tag: 'select', accessibleName: 'Shipment Type', options: ['Direct', 'Indirect'] }));
    expect(c.widgetClass).toBe('native-select');
    expect(c.strategy.action).toBe('select');
  });

  it('role=combobox / haspopup=listbox → combobox via trusted input', () => {
    const c = classifyControl(base({ tag: 'button', role: 'combobox', ariaHasPopup: 'listbox', accessibleName: 'Category' }));
    expect(c.widgetClass).toBe('aria-combobox');
    expect(c.strategy).toMatchObject({ action: 'combobox', inputTier: 'native', strategy: 'combobox-type-pick' });
    expect(c.strategy.verify).toBeDefined();
  });

  it('creatable (has a Create option) → type-and-enter', () => {
    const c = classifyControl(base({ tag: 'input', role: 'combobox', accessibleName: 'Organization', options: ['Acme', 'Create "Foo"'] }));
    expect(c.widgetClass).toBe('creatable-select');
    expect(c.strategy.strategy).toBe('type-and-enter');
  });

  it('async search field (Country/Port name) → async-search-select', () => {
    const c = classifyControl(base({ tag: 'input', accessibleName: 'POL', placeholder: 'Country, Port, Airport', ariaAutocomplete: 'list' }));
    expect(c.widgetClass).toBe('async-search-select');
    expect(c.strategy.action).toBe('combobox');
  });

  it('a BARE "Search ports…" input (no aria markers) → combobox type-then-PICK, not fill', () => {
    // The live Origin/Destination bug: typed "Mumbai" but never picked → form said
    // "Port of loading is required". Must be a type-then-pick combobox, not fill.
    const c = classifyControl(base({ tag: 'input', accessibleName: 'Origin', placeholder: 'Search ports...' }));
    expect(c.strategy.action).toBe('combobox');
    expect(c.strategy.strategy).toBe('combobox-type-pick');
    expect(c.strategy.action).not.toBe('fill');
  });

  it('spinbutton/number → fill', () => {
    expect(classifyControl(base({ tag: 'input', type: 'number', accessibleName: 'Transit Time' })).strategy.action).toBe('fill');
    expect(classifyControl(base({ tag: 'div', role: 'spinbutton', accessibleName: 'Free Time' })).widgetClass).toBe('number');
  });

  it('radio → select-by-click (supported)', () => {
    const c = classifyControl(base({ tag: 'input', type: 'radio', accessibleName: 'Import' }));
    expect(c.widgetClass).toBe('radio-group');
    expect(c.strategy).toMatchObject({ action: 'select-by-click', inputTier: 'native', supported: true });
  });

  it('button-group composite → select-by-click (supported)', () => {
    const c = classifyControl(base({ tag: 'div', role: 'group', accessibleName: 'Incoterms', composite: 'button-group', options: ['EXW', 'FCA', 'FOB'] }));
    expect(c.widgetClass).toBe('button-group');
    expect(c.strategy).toMatchObject({ action: 'select-by-click', supported: true });
    expect(c.strategy.verify).toBeDefined();
  });

  it('calendar date-picker button → flagged as needing schema support', () => {
    const c = classifyControl(base({ tag: 'button', accessibleName: 'dd/MM/yyyy', ariaHasPopup: 'dialog' }));
    expect(c.widgetClass).toBe('date-picker');
    expect(c.strategy.supported).toBe(false);
  });

  it('native date input → fillable', () => {
    const c = classifyControl(base({ tag: 'input', type: 'date', accessibleName: 'Ready to Load' }));
    expect(c.widgetClass).toBe('date-picker');
    expect(c.strategy.supported).toBe(true);
  });

  it('file upload → recognised but unsupported', () => {
    const c = classifyControl(base({ tag: 'input', type: 'file', accessibleName: 'Upload' }));
    expect(c.widgetClass).toBe('file-upload');
    expect(c.strategy.supported).toBe(false);
  });

  it('contenteditable rich-text surface → fill, flagged that formatting is lost', () => {
    const c = classifyControl(base({ tag: 'div', accessibleName: 'Notes', contentEditable: true }));
    expect(c.widgetClass).toBe('rich-text');
    expect(c.strategy).toMatchObject({ action: 'fill', inputTier: 'native', supported: true });
    expect(c.strategy.note).toMatch(/formatting/i);
  });

  it('a plain aria-pressed toggle button (no role at all) → checkbox/check', () => {
    const c = classifyControl(base({ tag: 'button', accessibleName: 'Active', ariaPressed: true }));
    expect(c.widgetClass).toBe('checkbox');
    expect(c.strategy.action).toBe('check');
  });

  it('month/week/time native inputs → date-picker, fillable', () => {
    for (const type of ['month', 'week', 'time']) {
      const c = classifyControl(base({ tag: 'input', type, accessibleName: 'When' }));
      expect(c.widgetClass).toBe('date-picker');
      expect(c.strategy.supported).toBe(true);
    }
  });

  it('range slider → its own class, fillable', () => {
    const c = classifyControl(base({ tag: 'input', type: 'range', accessibleName: 'Priority' }));
    expect(c.widgetClass).toBe('range');
    expect(c.strategy.supported).toBe(true);
  });

  it('color input → its own class, fillable', () => {
    const c = classifyControl(base({ tag: 'input', type: 'color', accessibleName: 'Label Color' }));
    expect(c.widgetClass).toBe('color');
    expect(c.strategy.supported).toBe(true);
  });

  it('native <select multiple> → select-many, not native-select', () => {
    const c = classifyControl(base({ tag: 'select', accessibleName: 'Tags', multiple: true, options: ['Red', 'Blue'] }));
    expect(c.widgetClass).toBe('multi-select');
    expect(c.strategy).toMatchObject({ action: 'select-many', inputTier: 'native', strategy: 'select-many', supported: true });
    expect(c.strategy.verify).toBeDefined();
  });

  it('a plain <select> without multiple stays native-select', () => {
    const c = classifyControl(base({ tag: 'select', accessibleName: 'Shipment Type', options: ['Direct'] }));
    expect(c.widgetClass).toBe('native-select');
  });

  // A tag/chip-input multi-select with no native .multiple to check — see
  // RawControl.tokenTrayContainer's doc comment (SAPUI5 MultiComboBox/
  // MultiInput, sourced from OpenUI5's own TokenizerRenderer.js).
  it('a token-tray text input (no native .multiple) → select-many, same as a native multi-select', () => {
    const c = classifyControl(base({ tag: 'input', accessibleName: 'Categories', tokenTrayContainer: true }));
    expect(c.widgetClass).toBe('multi-select');
    expect(c.strategy).toMatchObject({ action: 'select-many', inputTier: 'native', strategy: 'select-many', supported: true });
    expect(c.strategy.verify).toBeDefined();
  });
  it('an ordinary text input with no token tray is unaffected', () => {
    const c = classifyControl(base({ tag: 'input', type: 'text', accessibleName: 'Name' }));
    expect(c.widgetClass).not.toBe('multi-select');
  });

  it('otp-group composite → fill, strategy otp-split', () => {
    const c = classifyControl(base({ tag: 'div', accessibleName: 'Verification Code', composite: 'otp-group' }));
    expect(c.widgetClass).toBe('otp-group');
    expect(c.strategy).toMatchObject({ action: 'fill', inputTier: 'native', strategy: 'otp-split', supported: true });
    expect(c.strategy.verify).toBeDefined();
  });

  it('canvas (signature/drawing input) → recognised but honestly unsupported, never a fabricated strategy', () => {
    const c = classifyControl(base({ tag: 'canvas', accessibleName: 'Signature' }));
    expect(c.widgetClass).toBe('unsupported');
    expect(c.strategy.supported).toBe(false);
    expect(c.strategy.note).toMatch(/canvas/i);
  });

  it('a drag-and-drop-only dropzone → recognised but honestly unsupported', () => {
    const c = classifyControl(base({ tag: 'div', accessibleName: 'Drag and drop files here', dropzoneHint: true }));
    expect(c.widgetClass).toBe('unsupported');
    expect(c.strategy.supported).toBe(false);
    expect(c.strategy.note).toMatch(/drag-and-drop/i);
  });
});

describe('F4a — popover-container control classifies as a combobox (not text)', () => {
  it('an unlabelled input inside popover-container-* → type-then-pick combobox', () => {
    const c = classifyControl(base({ tag: 'input', accessibleName: 'Emails Email Type', placeholder: 'Select Type', containerClass: 'popover-container-emails_0_email_type_id' }));
    expect(c.strategy.action).toBe('combobox');
    expect(c.strategy.verify).toBeTruthy(); // a combobox must prove it committed
    expect(['aria-combobox', 'async-search-select']).toContain(c.widgetClass);
  });
  it('a plain input with NO container stays text/fill', () => {
    const c = classifyControl(base({ tag: 'input', accessibleName: 'Enter email address', placeholder: 'Enter email address' }));
    expect(c.strategy.action).toBe('fill');
    expect(c.widgetClass).toBe('text');
  });
});
