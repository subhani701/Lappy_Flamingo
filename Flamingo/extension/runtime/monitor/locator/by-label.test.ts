// findByLabel is the fallback this runtime leans on hardest: the production
// portal ships labels with no `for`, no wrapping, and no aria — proximity is
// the only anchor the DOM offers. These tests pin down each pass (proper
// association → proximity → tail-match → aria-label) plus the modal-scoping
// guarantee that stops it reading the background page's own fields.

import { describe, it, expect, beforeEach } from 'vitest';
import { findByLabel, normalizeLabel } from './by-label.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('findByLabel', () => {
  it('resolves via proper for/id association first', () => {
    document.body.innerHTML = '<label for="x">Name</label><input id="x" />';
    expect(findByLabel('Name')).toBe(document.getElementById('x'));
  });

  it('falls back to proximity — the nearest control in the label\'s container', () => {
    document.body.innerHTML = '<div><label>Category</label><input id="cat" /></div>';
    expect(findByLabel('Category')).toBe(document.getElementById('cat'));
  });

  it('strips a trailing required-field asterisk before comparing', () => {
    document.body.innerHTML = '<div><label>Category *</label><input id="cat" /></div>';
    expect(findByLabel('Category')).toBe(document.getElementById('cat'));
  });

  it('tail-matches when the wanted text has noise merged onto the front of a real label', () => {
    // The aria snapshot sometimes merges a neighbour's trailing words into a
    // field's label ("Delivery Shipment Type") — the real <label> is the suffix.
    document.body.innerHTML = '<div><label>Shipment Type</label><input id="tail" /></div>';
    expect(findByLabel('Delivery Shipment Type')).toBe(document.getElementById('tail'));
  });

  it('does not match an unrelated label with no word-boundary suffix relationship', () => {
    document.body.innerHTML = '<div><label>Category</label><input id="cat" /></div>';
    expect(findByLabel('Zebra')).toBeNull();
  });

  it('falls back to aria-label on the control itself when no <label> exists', () => {
    // aria-label fallback only applies to elements that behave as controls
    // (CONTROL_SELECTOR) — a plain button is resolved via getByRole instead.
    document.body.innerHTML = '<input aria-label="Add Phone" />';
    expect(findByLabel('Add Phone')).toBe(document.querySelector('input'));
  });

  it('scopes to the open modal — never resolves the background page\'s own field', () => {
    document.body.innerHTML = `
      <label>Name</label><input id="background-input" />
      <div role="dialog">
        <label>Name</label><input id="modal-input" />
      </div>
    `;
    expect(findByLabel('Name')).toBe(document.getElementById('modal-input'));
  });

  it('returns null when nothing matches', () => {
    document.body.innerHTML = '<label>Category</label><input id="cat" />';
    expect(findByLabel('Nonexistent Field')).toBeNull();
  });
});

describe('normalizeLabel', () => {
  it('collapses whitespace and strips a trailing asterisk', () => {
    expect(normalizeLabel('  Category   Name  * ')).toBe('Category Name');
  });
});
