import { describe, it, expect, beforeEach } from 'vitest';
import { findByRole } from './by-role.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('findByRole', () => {
  it('maps "heading" to a real <h1>-<h6>, not only [role="heading"]', () => {
    document.body.innerHTML = `<h2>Enquiry Details</h2>`;
    expect(findByRole('heading[name="Enquiry Details"]')).toBe(document.querySelector('h2'));
  });

  it('matches a native <button> for role "button"', () => {
    document.body.innerHTML = `<button>Save</button>`;
    expect(findByRole('button[name="Save"]')).toBe(document.querySelector('button'));
  });

  it('returns the first element of the role when no name filter is given', () => {
    document.body.innerHTML = `<button>First</button><button>Second</button>`;
    expect(findByRole('button')?.textContent).toBe('First');
  });

  it('falls back to a generic [role="x"] selector for unmapped roles', () => {
    document.body.innerHTML = `<div role="tab">Tab One</div>`;
    expect(findByRole('tab[name="Tab One"]')).toBe(document.querySelector('[role="tab"]'));
  });

  it('returns null when the spec cannot be parsed', () => {
    expect(findByRole('###')).toBeNull();
  });

  it('returns null when no element with that name exists', () => {
    document.body.innerHTML = `<button>Save</button>`;
    expect(findByRole('button[name="Cancel"]')).toBeNull();
  });
});
