import { describe, it, expect } from 'vitest';
import { markVisible } from '../../test-helpers.js';
import { scNorm, scTokens, scOptionMatches, scIsActive, scOptionCandidates, scText, scOwnText } from './option-match.js';

describe('scNorm / scTokens', () => {
  it('collapses whitespace and lowercases', () => {
    expect(scNorm('  FCA   Free  Carrier ')).toBe('fca free carrier');
  });
  it('tokenizes on non-alphanumeric boundaries', () => {
    expect(scTokens('FCA - Free Carrier')).toEqual(['fca', 'free', 'carrier']);
  });
});

describe('scOptionMatches', () => {
  it('matches on exact normalized equality', () => {
    expect(scOptionMatches('Sea', 'Sea')).toBe(true);
  });
  it('matches when the option is a token-prefix of the value', () => {
    expect(scOptionMatches('FCA', 'FCA - Free Carrier')).toBe(true);
  });
  it('does not match a token that only shares a text prefix, not a token prefix', () => {
    // "Sea" must not match "SEALEAD" — single merged token, not "sea" + "lead".
    expect(scOptionMatches('Sea', 'SEALEAD')).toBe(false);
  });
  it('rejects an empty option text', () => {
    expect(scOptionMatches('', 'Sea')).toBe(false);
  });
});

describe('scIsActive', () => {
  it('detects aria-pressed="true"', () => {
    const el = document.createElement('button');
    el.setAttribute('aria-pressed', 'true');
    expect(scIsActive(el)).toBe(true);
  });
  it('detects an "active"/"selected" class token', () => {
    const el = document.createElement('div');
    el.className = 'tile selected';
    expect(scIsActive(el)).toBe(true);
  });
  it('is false for a plain unselected tile', () => {
    const el = document.createElement('div');
    el.className = 'tile';
    expect(scIsActive(el)).toBe(false);
  });
});

describe('scOptionCandidates', () => {
  it('excludes rows that themselves contain a form control', () => {
    document.body.innerHTML = `
      <div id="scope">
        <button id="ok">Air</button>
        <div id="has-input"><input /></div>
      </div>`;
    const scope = document.getElementById('scope')!;
    markVisible(document.getElementById('ok')!);
    const ids = scOptionCandidates(scope).map((e) => e.id);
    expect(ids).toContain('ok');
    expect(ids).not.toContain('has-input');
  });
});

describe('scText / scOwnText', () => {
  it('scOwnText ignores a nested element\'s text, scText includes it', () => {
    document.body.innerHTML = `<div id="wrap">Outer <span>Inner</span></div>`;
    const el = document.getElementById('wrap')!;
    expect(scOwnText(el)).toBe('Outer');
    expect(scText(el)).toBe('Outer Inner');
  });
});
