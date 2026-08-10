import { describe, it, expect } from 'vitest';
import { optionMatches } from './matching.js';

describe('optionMatches', () => {
  it('matches on exact normalized text', () => {
    expect(optionMatches('Sea', 'sea')).toBe(true);
  });

  it('matches when the option is a token-prefix of the value ("FCA" vs "FCA - Free Carrier")', () => {
    expect(optionMatches('FCA', 'FCA - Free Carrier')).toBe(true);
  });

  it('does not match a service name that merely shares a text prefix ("Sea" vs "SEALEAD")', () => {
    // A substring match would wrongly accept this; token matching correctly rejects it.
    expect(optionMatches('Sea', 'SEALEAD')).toBe(false);
  });

  it('does not match unrelated text', () => {
    expect(optionMatches('Air', 'Sea')).toBe(false);
  });

  it('treats an empty option as never matching', () => {
    expect(optionMatches('', 'Sea')).toBe(false);
  });
});
