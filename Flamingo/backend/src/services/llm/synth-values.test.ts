// snapToOption — the strict-select safety net for AI value synthesis: an option-bearing control
// must never receive a value that isn't one of its real options.
import { describe, it, expect } from 'vitest';
import { snapToOption } from './synth-values.js';

describe('snapToOption', () => {
  const modes = ['Air', 'Road', 'Sea'];

  it('passes a value through verbatim when the control has no options', () => {
    expect(snapToOption('john@example.com', undefined)).toBe('john@example.com');
    expect(snapToOption('42', [])).toBe('42');
  });
  it('keeps an exact option', () => {
    expect(snapToOption('Road', modes)).toBe('Road');
  });
  it('snaps a case/space-different value to the canonical option', () => {
    expect(snapToOption(' road ', modes)).toBe('Road');
    expect(snapToOption('AIR', modes)).toBe('Air');
  });
  it('snaps a substring/superstring match to the real option', () => {
    expect(snapToOption('By Sea', modes)).toBe('Sea');
  });
  it('falls back to the first option when nothing matches (never an invalid value)', () => {
    expect(snapToOption('Rocket', modes)).toBe('Air');
  });
});
