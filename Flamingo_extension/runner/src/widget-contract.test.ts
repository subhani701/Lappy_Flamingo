// F6 — widget-contract derivation. Given a serialized observation of what appeared
// after typing into a widget, derive a stable optionContainer + optionRow + commit.
import { describe, it, expect } from 'vitest';
import { deriveContract, containerSelector, rowSelector, commitMechanism, type WidgetObservation } from '../../shared/widget-contract.js';

const vp = { w: 1538, h: 923 };
const row = (over: Partial<{ classes: string[]; role: string; clickable: boolean; text: string }>) => ({
  tag: 'div',
  classes: [],
  clickable: true,
  text: 'Mumbai',
  ...over,
});

describe('F6 — the exact Competitive Intelligence port panel', () => {
  const obs: WidgetObservation = {
    viewport: vp,
    overlays: [
      // the app's full-page FlexLayout shell (must be ignored)
      { classes: ['absolute', 'top-0', 'left-0', 'right-0', 'bottom-0', 'bg-background'], width: 1538, height: 923, rows: [] },
      // the floating port results panel
      {
        classes: ['absolute', 'w-full', 'bg-background', 'border-2', 'rounded-md'],
        width: 420,
        height: 280,
        rows: [row({ classes: ['p-3', 'bg-muted', 'cursor-pointer', 'flex'], text: 'Mumbai' }), row({ classes: ['p-3', 'cursor-pointer'], text: 'Mumbai Port' })],
      },
    ],
  };
  const c = deriveContract(obs)!;

  it('ignores the full-page shell and picks the results panel', () => {
    expect(c).not.toBeNull();
    expect(c.optionContainer).toBe('[class*="absolute"][class*="border-2"]');
  });
  it('derives a cursor-pointer option row', () => expect(c.optionRow).toBe('[class*="cursor-pointer"]'));
  it('commit is click-option', () => expect(c.commit).toBe('click-option'));
});

describe('F6 — containerSelector', () => {
  it('prefers an ARIA role', () => {
    expect(containerSelector({ role: 'listbox', classes: ['x'], width: 1, height: 1, rows: [] })).toBe('[role="listbox"]');
  });
  it('prefers a semantic class (popover-container)', () => {
    expect(containerSelector({ classes: ['popover-container-emails_0_email_type_id', 'absolute'], width: 1, height: 1, rows: [] })).toBe('[class*="popover-container-emails_0_email_type_id"]');
  });
  it('falls back to positioning + chrome token', () => {
    expect(containerSelector({ classes: ['absolute', 'w-full', 'shadow-lg'], width: 1, height: 1, rows: [] })).toBe('[class*="absolute"][class*="shadow-lg"]');
  });
});

describe('F6 — rowSelector', () => {
  it('role=option wins', () => expect(rowSelector([row({ role: 'option' })])).toBe('[role="option"]'));
  it('cmdk-item next', () => expect(rowSelector([row({ classes: ['cmdk-item'] })])).toBe('[cmdk-item]'));
  it('cursor-pointer next', () => expect(rowSelector([row({ classes: ['p-2', 'cursor-pointer'] })])).toBe('[class*="cursor-pointer"]'));
  it('else a shared class token', () => {
    expect(rowSelector([row({ classes: ['result-item', 'a'] }), row({ classes: ['result-item', 'b'] })])).toBe('[class*="result-item"]');
  });
});

describe('F6 — commit + edge cases', () => {
  it('a dialog container → modal-row-select', () => {
    expect(commitMechanism({ role: 'dialog', classes: [], width: 1, height: 1, rows: [row({})] })).toBe('modal-row-select');
  });
  it('no rows at all → enter-key', () => {
    expect(commitMechanism({ classes: ['absolute'], width: 1, height: 1, rows: [] })).toBe('enter-key');
  });
  it('nothing option-like appeared → null contract (runtime falls back)', () => {
    expect(deriveContract({ viewport: vp, overlays: [{ classes: ['absolute', 'bg-background'], width: 1538, height: 923, rows: [] }] })).toBeNull();
  });
  it('empty observation → null', () => {
    expect(deriveContract({ viewport: vp, overlays: [] })).toBeNull();
  });
});
