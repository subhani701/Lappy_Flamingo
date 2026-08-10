// The stray-modal guard is what lets a fill survive a control accidentally
// opening a dialog OVER the form. The one rule that must never break: the
// form-as-modal itself, once baselined, is never touched.

import { describe, it, expect, beforeEach } from 'vitest';
import { markBaselineDialogs, dismissStrayDialogs } from './dialog-guard.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('markBaselineDialogs / dismissStrayDialogs', () => {
  it('marks every dialog open before the run starts as baseline', () => {
    document.body.innerHTML = `<div role="dialog" id="form-modal"></div>`;
    const count = markBaselineDialogs();
    expect(count).toBe(1);
    expect(document.getElementById('form-modal')?.getAttribute('data-rpa-baseline')).toBe('1');
  });

  it('never dismisses the baselined form-as-modal', () => {
    document.body.innerHTML = `<div role="dialog" id="form-modal"></div>`;
    markBaselineDialogs();
    const result = dismissStrayDialogs();
    expect(result).toEqual({ closed: 0, remaining: 0 });
    expect(document.getElementById('form-modal')?.isConnected).toBe(true);
  });

  it('closes a stray dialog via its Cancel/Close button', () => {
    // Baseline BEFORE the stray dialog exists — mirrors the real sequence: the
    // form-modal is open when filling starts, and a mis-clicked control opens
    // the stray dialog only DURING filling.
    document.body.innerHTML = `<div role="dialog" id="form-modal"></div>`;
    markBaselineDialogs();

    document.body.insertAdjacentHTML(
      'beforeend',
      `<div role="dialog" id="stray"><button id="cancel-btn">Cancel</button></div>`,
    );
    const cancelBtn = document.getElementById('cancel-btn')!;
    // Escape alone doesn't close this fixture (no real widget wired up) — the
    // button click is what removes it, simulating the portal's own handler.
    cancelBtn.addEventListener('click', () => document.getElementById('stray')?.remove());

    const result = dismissStrayDialogs();
    expect(result.closed).toBe(1);
    expect(document.getElementById('stray')).toBeNull();
    expect(document.getElementById('form-modal')?.isConnected).toBe(true);
  });

  it('reports a stray dialog it could not close as remaining', () => {
    document.body.innerHTML = `<div role="dialog" id="stray"></div>`;
    // No baseline call — the dialog is stray but has no close affordance and
    // doesn't react to Escape in this fixture.
    const result = dismissStrayDialogs();
    expect(result.closed).toBe(0);
    expect(result.remaining).toBe(1);
  });
});
