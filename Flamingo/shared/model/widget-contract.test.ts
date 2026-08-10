// F6 — widget-contract derivation. Given a serialized observation of what appeared
// after typing into a widget, derive a stable optionContainer + optionRow + commit.
import { describe, it, expect } from 'vitest';
import { deriveContract, containerSelector, rowSelector, commitMechanism, openStrategy, discoveryStrategy, verifyStrategy, type WidgetObservation } from './widget-contract.js';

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

describe('F6 — the complete 5-strategy contract', () => {
  const obs: WidgetObservation = {
    viewport: vp,
    overlays: [{ role: 'listbox', classes: ['absolute'], width: 300, height: 200, rows: [row({ role: 'option', text: 'Mumbai Port (INMUN)' })] }],
  };
  it('an async-search-select opens by TYPING and discovers per-keystroke', () => {
    const c = deriveContract(obs, { widgetClass: 'async-search-select' })!;
    expect(c.open).toBe('type');
    expect(c.discovery).toBe('type-to-search');
    expect(c.optionContainer).toBe('[role="listbox"]');
    expect(c.optionRow).toBe('[role="option"]');
    expect(c.commit).toBe('click-option');
    expect(c.verify).toEqual({ readBack: 'value', match: 'contains', normalize: 'none' });
  });
  it('an aria-combobox (static list) opens by CLICK and discovers statically', () => {
    const c = deriveContract(obs, { widgetClass: 'aria-combobox' })!;
    expect(c.open).toBe('click');
    expect(c.discovery).toBe('static');
  });
  it('with no hint, defaults are safe (click / type-to-search)', () => {
    const c = deriveContract(obs)!;
    expect(c.open).toBe('click');
    expect(c.discovery).toBe('type-to-search');
  });
  it('every learned contract carries all five strategies', () => {
    const c = deriveContract(obs, { widgetClass: 'async-search-select' })!;
    for (const k of ['open', 'discovery', 'optionContainer', 'select', 'commit', 'verify'] as const) expect(c[k]).toBeDefined();
  });
});

describe('F6 — per-strategy helpers', () => {
  it('openStrategy: async → type, static → click', () => {
    expect(openStrategy('async-search-select')).toBe('type');
    expect(openStrategy('creatable-select')).toBe('type');
    expect(openStrategy('aria-combobox')).toBe('click');
    expect(openStrategy(undefined)).toBe('click');
  });
  it('discoveryStrategy: async → type-to-search, aria/native → static', () => {
    expect(discoveryStrategy('async-search-select')).toBe('type-to-search');
    expect(discoveryStrategy('aria-combobox')).toBe('static');
    expect(discoveryStrategy('native-select')).toBe('static');
  });
  it('verifyStrategy is a value/contains read-back', () => {
    expect(verifyStrategy('async-search-select')).toEqual({ readBack: 'value', match: 'contains', normalize: 'none' });
  });
});

describe('F6 — false-positive guard (shell / layout / upload / oversized can never be a contract)', () => {
  const vpBig = { w: 1538, h: 923 };
  it('rejects a flexlayout page shell even when it holds clickable rows (the Ready-to-Load bug)', () => {
    const obs: WidgetObservation = {
      viewport: vpBig,
      overlays: [{ classes: ['flexlayout__tab', 'absolute'], width: 1400, height: 800, rows: [row({ classes: ['cursor-pointer'], text: '12 Aug' })] }],
    };
    expect(deriveContract(obs, { widgetClass: 'aria-combobox' })).toBeNull();
  });
  it('rejects an upload / dropzone container', () => {
    const obs: WidgetObservation = {
      viewport: vpBig,
      overlays: [{ classes: ['upload-dropzone', 'absolute'], width: 300, height: 160, rows: [row({ classes: ['cursor-pointer'], text: 'Browse' })] }],
    };
    expect(deriveContract(obs)).toBeNull();
  });
  it('rejects an oversized panel (area > 60% of viewport) — a layout region, not a dropdown', () => {
    const obs: WidgetObservation = {
      viewport: vpBig,
      overlays: [{ classes: ['absolute', 'border'], width: 1200, height: 800, rows: [row({ classes: ['cursor-pointer'] })] }],
    };
    expect(deriveContract(obs)).toBeNull();
  });
  it('rejects a panel with NO option rows (proves nothing appeared)', () => {
    const obs: WidgetObservation = { viewport: vpBig, overlays: [{ role: 'listbox', classes: ['absolute', 'border-2'], width: 300, height: 200, rows: [] }] };
    expect(deriveContract(obs)).toBeNull();
  });
  it('still accepts a genuine small results panel next to a shell overlay', () => {
    const obs: WidgetObservation = {
      viewport: vpBig,
      overlays: [
        { classes: ['flexlayout__tab'], width: 1400, height: 800, rows: [row({ classes: ['cursor-pointer'] })] }, // shell — ignored
        { role: 'listbox', classes: ['absolute', 'border-2'], width: 320, height: 240, rows: [row({ role: 'option', text: 'Mumbai' })] },
      ],
    };
    expect(deriveContract(obs)!.optionContainer).toBe('[role="listbox"]');
  });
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
