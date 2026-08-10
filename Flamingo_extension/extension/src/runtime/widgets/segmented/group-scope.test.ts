import { describe, it, expect, beforeEach } from 'vitest';
import { markVisible } from '../../test-helpers.js';
import { scLabelText, scLabelEl, scGroupScope } from './group-scope.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('scLabelText', () => {
  it('strips a getByLabel: prefix', () => {
    expect(scLabelText('getByLabel:Incoterms')).toBe('Incoterms');
  });
  it('extracts the name from a getByRole:role[name="..."] locator', () => {
    expect(scLabelText('getByRole:group[name="Mode of Shipment"]')).toBe('Mode of Shipment');
  });
  it('leaves a bare CSS selector unchanged', () => {
    expect(scLabelText('#incoterms')).toBe('#incoterms');
  });
});

describe('scLabelEl', () => {
  it('prefers the smallest matching element when more than one candidate qualifies', () => {
    document.body.innerHTML = `
      <div id="wordy">Incoterms and other surrounding text</div>
      <div id="exact">Incoterms</div>`;
    // Both satisfy own===want || own.startsWith(want); "exact" is shorter.
    const found = scLabelEl(document, 'Incoterms');
    expect(found?.id).toBe('exact');
  });

  it('never matches an element that itself contains a form control', () => {
    document.body.innerHTML = `<div id="has-input">Incoterms <input /></div>`;
    expect(scLabelEl(document, 'Incoterms')).toBeNull();
  });

  it('matches a label whose own text starts with the wanted string (a trailing required-marker)', () => {
    document.body.innerHTML = `<span id="lbl">Incoterms*</span>`;
    expect(scLabelEl(document, 'Incoterms')?.id).toBe('lbl');
  });
});

describe('scGroupScope', () => {
  it('finds the nearest following sibling holding >=2 option candidates', () => {
    document.body.innerHTML = `
      <div>
        <span id="label">Incoterms</span>
        <div id="options">
          <button>FCA</button>
          <button>CIF</button>
        </div>
      </div>`;
    document.querySelectorAll('button').forEach((b) => markVisible(b));
    const scope = scGroupScope(document.getElementById('label')!);
    expect(scope.id).toBe('options');
  });

  it('walks up a level when the immediate parent has no qualifying sibling', () => {
    document.body.innerHTML = `
      <div>
        <div><span id="label">Incoterms</span></div>
        <div id="options">
          <button>FCA</button>
          <button>CIF</button>
        </div>
      </div>`;
    document.querySelectorAll('button').forEach((b) => markVisible(b));
    const scope = scGroupScope(document.getElementById('label')!);
    expect(scope.id).toBe('options');
  });
});
