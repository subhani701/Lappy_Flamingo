import { describe, it, expect, beforeEach } from 'vitest';
import { markVisible } from '../test-helpers.js';
import { findByLabel, findByLabelNth, normalizeLabel } from './by-label.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('normalizeLabel', () => {
  it('collapses whitespace and strips a trailing required-marker asterisk', () => {
    expect(normalizeLabel('  Gross  Weight  * ')).toBe('Gross Weight');
  });
});

describe('findByLabel', () => {
  it('resolves via a proper for= association', () => {
    document.body.innerHTML = `<label for="w">Weight</label><input id="w" />`;
    expect(findByLabel('Weight')).toBe(document.getElementById('w'));
  });

  it('resolves via a nested control inside the label', () => {
    document.body.innerHTML = `<label>Weight<input id="w" /></label>`;
    expect(findByLabel('Weight')).toBe(document.getElementById('w'));
  });

  it('resolves via proximity when the label has no for/nesting (this portal\'s common case)', () => {
    document.body.innerHTML = `
      <div class="field">
        <label>Weight</label>
        <input id="w" />
      </div>`;
    expect(findByLabel('Weight')).toBe(document.getElementById('w'));
  });

  it('matches the label that is the TAIL of a noisy wanted string', () => {
    document.body.innerHTML = `
      <div class="field"><label>Shipment Type</label><input id="st" /></div>`;
    // The aria snapshot merged a neighbour's words onto the front of this label.
    expect(findByLabel('Delivery Shipment Type')).toBe(document.getElementById('st'));
  });

  it('falls back to a control\'s own aria-label', () => {
    document.body.innerHTML = `<input id="w" aria-label="Weight" />`;
    expect(findByLabel('Weight')).toBe(document.getElementById('w'));
  });

  it('returns null when nothing matches', () => {
    document.body.innerHTML = `<label>Other</label><input />`;
    expect(findByLabel('Weight')).toBeNull();
  });

  it('scopes to the topmost open dialog, never the background page', () => {
    document.body.innerHTML = `
      <div>
        <label>Weight</label><input id="background" />
      </div>
      <div role="dialog">
        <label>Weight</label><input id="modal" />
      </div>`;
    markVisible(document.querySelector('[role="dialog"]')!);
    expect(findByLabel('Weight')).toBe(document.getElementById('modal'));
  });
});

describe('findByLabelNth', () => {
  it('picks the k-th control sharing one on-page label, in document order', () => {
    document.body.innerHTML = `
      <div class="field"><label>Accounting</label><input id="a1" /></div>
      <div class="field"><label>Accounting</label><input id="a2" /></div>
      <div class="field"><label>Accounting</label><input id="a3" /></div>`;
    expect(findByLabelNth('Accounting|2')).toBe(document.getElementById('a2'));
  });

  it('falls back to plain findByLabel when the spec has no |k suffix', () => {
    document.body.innerHTML = `<div class="field"><label>Weight</label><input id="w" /></div>`;
    expect(findByLabelNth('Weight')).toBe(document.getElementById('w'));
  });

  it('returns null for an out-of-range k', () => {
    document.body.innerHTML = `<div class="field"><label>Weight</label><input id="w" /></div>`;
    expect(findByLabelNth('Weight|5')).toBeNull();
  });
});
