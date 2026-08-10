import { describe, it, expect } from 'vitest';
import { classifyControl, type RawControl } from './form-model.js';

const base = (over: Partial<RawControl>): RawControl => ({ tag: 'input', accessibleName: 'X', locator: 'getByLabel:X', ...over });

describe('classifyControl (deterministic widget intelligence)', () => {
  it('an "Upload supporting documents" control → file-upload, DRIVABLE via the upload action', () => {
    const c = classifyControl(base({ tag: 'button', role: 'combobox', ariaHasPopup: 'listbox', accessibleName: 'Upload supporting documents' }));
    expect(c.widgetClass).toBe('file-upload');
    expect(c.strategy.supported).toBe(true); // now drivable (setFileInputFiles), not rejected
    expect(c.strategy.action).toBe('upload');
    expect(c.strategy.inputTier).toBe('cdp');
  });
  it('a native input[type=file] → file-upload/upload', () => {
    const c = classifyControl(base({ tag: 'input', type: 'file', accessibleName: 'Attachment' }));
    expect(c.widgetClass).toBe('file-upload');
    expect(c.strategy.action).toBe('upload');
  });
  it('an "Attach files" / drag-and-drop control → file-upload', () => {
    expect(classifyControl(base({ tag: 'div', accessibleName: 'Attach files' })).widgetClass).toBe('file-upload');
    expect(classifyControl(base({ tag: 'div', accessibleName: 'Drag and drop your file here' })).widgetClass).toBe('file-upload');
  });
  it('a normal combobox named without "upload" is unaffected', () => {
    expect(classifyControl(base({ tag: 'button', role: 'combobox', ariaHasPopup: 'listbox', accessibleName: 'Category' })).widgetClass).toBe('aria-combobox');
  });

  describe('date pickers → date-picker, NEVER combobox (PLAN §1.6)', () => {
    it('a date-mask placeholder on a role=combobox trigger (the "Ready to Load" bug) → date-picker', () => {
      const c = classifyControl(base({ tag: 'button', role: 'combobox', accessibleName: 'Ready to Load', placeholder: 'dd/MM/yyyy' }));
      expect(c.widgetClass).toBe('date-picker');
    });
    it('native input[type=date] → date-picker', () => {
      expect(classifyControl(base({ tag: 'input', type: 'date', accessibleName: 'ETD Date' })).widgetClass).toBe('date-picker');
    });
    it('various date masks/separators/orders are all recognised', () => {
      for (const mask of ['dd/mm/yyyy', 'mm-dd-yyyy', 'yyyy.mm.dd', 'd/m/yy']) {
        expect(classifyControl(base({ tag: 'input', accessibleName: `Pick ${mask}` })).widgetClass).toBe('date-picker');
      }
    });
    it('a \\bdate\\b word + calendar affordance (button/grid) → date-picker', () => {
      expect(classifyControl(base({ tag: 'button', ariaHasPopup: 'grid', accessibleName: 'Delivery Date' })).widgetClass).toBe('date-picker');
    });
    it('does NOT mis-fire on "Update"/"Validate"/"Candidate" (no \\bdate\\b boundary, no mask)', () => {
      expect(classifyControl(base({ tag: 'button', accessibleName: 'Update' })).widgetClass).not.toBe('date-picker');
      expect(classifyControl(base({ tag: 'input', accessibleName: 'Candidate name' })).widgetClass).not.toBe('date-picker');
    });
    it('a plain "date" word with NO calendar affordance stays non-date (avoids false positives)', () => {
      // an input literally labelled "date" but with no button/grid/calendar signal → not forced to date-picker
      expect(classifyControl(base({ tag: 'input', type: 'text', accessibleName: 'Date' })).widgetClass).toBe('text');
    });
  });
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

  it('calendar date-picker button → date-picker, now learnable/supported (§1.6, was "pending schema")', () => {
    const c = classifyControl(base({ tag: 'button', accessibleName: 'dd/MM/yyyy', ariaHasPopup: 'dialog' }));
    expect(c.widgetClass).toBe('date-picker');
    expect(c.strategy.supported).toBe(true); // calendar is learnable via the F6 calendar probe
    expect(c.strategy.strategy).toBe('date');
  });

  it('native date input → fillable', () => {
    const c = classifyControl(base({ tag: 'input', type: 'date', accessibleName: 'Ready to Load' }));
    expect(c.widgetClass).toBe('date-picker');
    expect(c.strategy.supported).toBe(true);
  });

  it('file upload → file-upload, drivable via the upload action (§1.5)', () => {
    const c = classifyControl(base({ tag: 'input', type: 'file', accessibleName: 'Upload' }));
    expect(c.widgetClass).toBe('file-upload');
    expect(c.strategy.supported).toBe(true);
    expect(c.strategy.action).toBe('upload');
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
