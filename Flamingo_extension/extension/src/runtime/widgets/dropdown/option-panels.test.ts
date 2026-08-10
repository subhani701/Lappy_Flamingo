import { describe, it, expect } from 'vitest';
import { markVisible } from '../../test-helpers.js';
import { isCreatableRow, isPlaceholderRow, floatingOptionPanels } from './option-panels.js';

describe('isCreatableRow', () => {
  it('flags a leading "+" as a create affordance', () => {
    expect(isCreatableRow('+ Add New Item')).toBe(true);
    expect(isCreatableRow('＋ Create')).toBe(true);
  });
  it('flags create/add phrasing anywhere in the text', () => {
    expect(isCreatableRow('Create Job Type Master')).toBe(true);
    expect(isCreatableRow('Add new customer')).toBe(true);
  });
  it('does not flag an ordinary option', () => {
    expect(isCreatableRow('General Cargo (98)')).toBe(false);
    expect(isCreatableRow('')).toBe(false);
  });
});

describe('isPlaceholderRow', () => {
  it('flags empty, overlong, and placeholder-wording rows', () => {
    expect(isPlaceholderRow('')).toBe(true);
    expect(isPlaceholderRow('x'.repeat(80))).toBe(true);
    expect(isPlaceholderRow('Select an option')).toBe(true);
    expect(isPlaceholderRow('Loading…')).toBe(true);
  });
  it('does not flag a normal short option', () => {
    expect(isPlaceholderRow('Sea Freight')).toBe(false);
  });
});

describe('floatingOptionPanels', () => {
  it('finds a small absolutely-positioned panel holding option rows', () => {
    document.body.innerHTML = `
      <div id="panel" style="position:absolute">
        <div class="cursor-pointer">Sea Freight</div>
      </div>`;
    const panel = document.getElementById('panel')!;
    const row = panel.querySelector('.cursor-pointer')!;
    markVisible(panel, { width: 200, height: 120 });
    markVisible(row, { width: 200, height: 24 });
    const found = floatingOptionPanels();
    expect(found).toContain(panel);
  });

  it('never treats a near-full-viewport absolute element as a panel (the page shell)', () => {
    document.body.innerHTML = `
      <div id="shell" style="position:absolute">
        <div class="cursor-pointer">Sea Freight</div>
      </div>`;
    const shell = document.getElementById('shell')!;
    const row = shell.querySelector('.cursor-pointer')!;
    // As wide/tall as the (mocked) viewport — this is the page shell, never a dropdown.
    markVisible(shell, { width: window.innerWidth, height: window.innerHeight });
    markVisible(row, { width: 200, height: 24 });
    expect(floatingOptionPanels()).not.toContain(shell);
  });

  it('ignores a statically-positioned element even if it holds option-like rows', () => {
    document.body.innerHTML = `
      <div id="static">
        <div class="cursor-pointer">Sea Freight</div>
      </div>`;
    const el = document.getElementById('static')!;
    markVisible(el, { width: 200, height: 120 });
    expect(floatingOptionPanels()).not.toContain(el);
  });
});
