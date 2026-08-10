import { describe, it, expect, beforeEach } from 'vitest';
import { markVisible } from '../../test-helpers.js';
import { clickOption, pickFirstOption } from './commit-option.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

function stubLayout(root: Element): void {
  root.querySelectorAll('*').forEach((el) => {
    markVisible(el, { width: 150, height: 20 });
    (el as HTMLElement).scrollIntoView = () => {};
  });
}

describe('clickOption', () => {
  it('clicks the matched option element directly (no coordinates)', () => {
    document.body.innerHTML = `<div role="listbox" id="p"><div role="option">Sea Freight</div></div>`;
    const panel = document.getElementById('p')!;
    markVisible(panel, { width: 200, height: 200 });
    stubLayout(panel);
    let clicked = false;
    panel.querySelector('[role="option"]')!.addEventListener('click', () => { clicked = true; });
    expect(clickOption('Sea Freight')).toBe(true);
    expect(clicked).toBe(true);
  });

  it('returns false when nothing matches', () => {
    expect(clickOption('Sea Freight')).toBe(false);
  });
});

describe('pickFirstOption', () => {
  it('clicks the first real option, ignoring create/placeholder rows, and returns its label', () => {
    document.body.innerHTML = `
      <div role="listbox" id="p">
        <div role="option">+ Add new port</div>
        <div role="option">Select…</div>
        <div role="option">Colombo</div>
      </div>`;
    const panel = document.getElementById('p')!;
    markVisible(panel, { width: 200, height: 200 });
    stubLayout(panel);
    expect(pickFirstOption()).toBe('Colombo');
  });

  it('returns empty when no dropdown is open', () => {
    expect(pickFirstOption()).toBe('');
  });

  it('returns empty when every row is a create or placeholder row', () => {
    document.body.innerHTML = `
      <div role="listbox" id="p">
        <div role="option">+ Add new port</div>
        <div role="option">Loading…</div>
      </div>`;
    const panel = document.getElementById('p')!;
    markVisible(panel, { width: 200, height: 200 });
    stubLayout(panel);
    expect(pickFirstOption()).toBe('');
  });
});
