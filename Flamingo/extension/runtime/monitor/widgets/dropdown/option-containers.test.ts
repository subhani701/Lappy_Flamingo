// findVisibleOption carries the fix for a real incident: an unscoped search
// matched a Suspects-list cell reading "Corporate Offices" and clicked it,
// loading the wrong existing record. These tests pin the three guards that
// prevent a repeat — never search outside an open dropdown container, never
// treat a near-full-viewport element as a container, never click a "create
// new" affordance — plus the matching tiers (exact → prefix → fuzzy prefix).

import { describe, it, expect, beforeEach } from 'vitest';
import { findVisibleOption } from './option-containers.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('findVisibleOption', () => {
  it('matches an exact option inside an open listbox', () => {
    document.body.innerHTML = `
      <div role="listbox">
        <div role="option">Ahmedabad</div>
        <div role="option">Mumbai</div>
      </div>
    `;
    const hit = findVisibleOption('Mumbai');
    expect(hit?.textContent).toBe('Mumbai');
  });

  it('never matches anything when no dropdown container is open', () => {
    document.body.innerHTML = `<div>Mumbai</div>`; // not inside any OPTION_CONTAINERS selector
    expect(findVisibleOption('Mumbai')).toBeNull();
  });

  it('never commits a "create new" affordance, even if it textually matches', () => {
    document.body.innerHTML = `
      <div role="listbox">
        <div role="option">+ Create New</div>
      </div>
    `;
    expect(findVisibleOption('New')).toBeNull();
  });

  it('rejects a near-full-viewport element as a dropdown container', () => {
    Object.defineProperty(window, 'innerWidth', { value: 1920, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 1080, configurable: true });
    document.body.innerHTML = `
      <div role="listbox">
        <div role="option">Mumbai</div>
      </div>
    `;
    const container = document.querySelector('[role="listbox"]') as HTMLElement;
    // A real dropdown is a small overlay; a page-spanning container (the app's
    // own FlexLayout page shell) must never be treated as one.
    container.getBoundingClientRect = () => ({
      x: 0, y: 0, width: 1900, height: 1000, top: 0, left: 0, right: 1900, bottom: 1000, toJSON: () => ({}),
    });
    expect(findVisibleOption('Mumbai')).toBeNull();
  });

  it('falls back to a loose 6-character-prefix match when nothing matches more precisely', () => {
    document.body.innerHTML = `
      <div role="listbox">
        <div role="option">General Cargo (98)</div>
      </div>
    `;
    // "General Merchandise" doesn't fully match, but shares the first 6 chars.
    const hit = findVisibleOption('General Merchandise');
    expect(hit?.textContent).toBe('General Cargo (98)');
  });

  it('prefers a real [role="option"] over a plain element with the same text', () => {
    document.body.innerHTML = `
      <div role="listbox">
        <div>Match</div>
        <span role="option">Match</span>
      </div>
    `;
    const hit = findVisibleOption('Match');
    expect(hit?.getAttribute('role')).toBe('option');
  });

  it('falls back to global heuristics when a learned contract container is stale', () => {
    document.body.innerHTML = `
      <div role="listbox">
        <div role="option">Mumbai</div>
      </div>
    `;
    // The F6 contract points at a container that no longer exists on the page.
    const hit = findVisibleOption('Mumbai', { optionContainer: '.stale-contract-selector' });
    expect(hit?.textContent).toBe('Mumbai');
  });
});
