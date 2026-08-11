// resolveControlId — the LLM-output normalizer that fixed the "0 bound / N unmatched" bug where
// the model echoed control ids wrapped in the prompt's display brackets (`[getByLabel:Foo]`).
import { describe, it, expect } from 'vitest';
import { resolveControlId } from './map-model.js';

const validIds = new Set(['getByLabel:Mode of Shipment', 'getByLabel:POL']);
const byName = new Map([['Mode of Shipment', 'getByLabel:Mode of Shipment']]);

describe('resolveControlId', () => {
  it('accepts a plain valid id', () => {
    expect(resolveControlId('getByLabel:POL', validIds, byName)).toBe('getByLabel:POL');
  });
  it('strips the display brackets the prompt uses (the real bug)', () => {
    expect(resolveControlId('[getByLabel:Mode of Shipment]', validIds, byName)).toBe('getByLabel:Mode of Shipment');
  });
  it('trims surrounding whitespace', () => {
    expect(resolveControlId('  getByLabel:POL  ', validIds, byName)).toBe('getByLabel:POL');
  });
  it('falls back to accessibleName when the model returns the label instead of the id', () => {
    expect(resolveControlId('Mode of Shipment', validIds, byName)).toBe('getByLabel:Mode of Shipment');
  });
  it('returns null for a genuinely unknown control (still fails loud)', () => {
    expect(resolveControlId('[getByLabel:Nonexistent]', validIds, byName)).toBeNull();
  });
});

// Real bug: a section-disambiguated name like "Account Code (AP (Accounts Payable) Details)"
// caused EVERY field on a real Accounts-module form to fall back to a blank synthesized value —
// the model reliably echoed the plain label and dropped the "(Section)" qualifier, and byName's
// exact-match-only lookup rejected all of them.
const longName = 'Account Code (AP (Accounts Payable) Details)';
const disambiguatedIds = new Set(['getByLabel:Account Code~ap']);
const disambiguatedByName = new Map([[longName, 'getByLabel:Account Code~ap']]);

describe('resolveControlId — tolerant match for long, section-disambiguated names', () => {
  it('resolves when the model drops the trailing "(Section)" qualifier', () => {
    expect(resolveControlId('Account Code', disambiguatedIds, disambiguatedByName)).toBe('getByLabel:Account Code~ap');
  });
  it('is case/space-insensitive', () => {
    expect(resolveControlId('  account   code  (ap (accounts payable) details)  ', disambiguatedIds, disambiguatedByName)).toBe(
      'getByLabel:Account Code~ap',
    );
  });
  it('never guesses when the shortened form is genuinely ambiguous between two controls', () => {
    const ids = new Set(['getByLabel:Account Code~ap', 'getByLabel:Account Code~ar']);
    const names = new Map([
      ['Account Code (AP (Accounts Payable) Details)', 'getByLabel:Account Code~ap'],
      ['Account Code (AR (Accounts Receivable) Details)', 'getByLabel:Account Code~ar'],
    ]);
    expect(resolveControlId('Account Code', ids, names)).toBeNull();
  });
});
