import { describe, it, expect, beforeEach } from 'vitest';
import { findByRole } from './by-role.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('findByRole', () => {
  it('resolves a native <button> for role "button" with no name qualifier', () => {
    document.body.innerHTML = `<button id="b">Save</button>`;
    expect(findByRole('button')).toBe(document.getElementById('b'));
  });

  it('resolves a native heading element for role "heading"', () => {
    document.body.innerHTML = `<h2 id="h">Booking Details</h2>`;
    expect(findByRole('heading')).toBe(document.getElementById('h'));
  });

  it('filters by accessible name when [name="..."] is given', () => {
    document.body.innerHTML = `<button id="save">Save</button><button id="cancel">Cancel</button>`;
    expect(findByRole('button[name="Save"]')).toBe(document.getElementById('save'));
    expect(findByRole('button[name="Cancel"]')).toBe(document.getElementById('cancel'));
  });

  it('returns null when no button carries the wanted name', () => {
    document.body.innerHTML = `<button>Save</button>`;
    expect(findByRole('button[name="Submit"]')).toBeNull();
  });

  it('falls back to a bare [role="..."] selector for roles with no native mapping', () => {
    document.body.innerHTML = `<div role="alert" id="a">Error</div>`;
    expect(findByRole('alert')).toBe(document.getElementById('a'));
  });

  it('returns null for a malformed spec', () => {
    expect(findByRole('button[name=')).toBeNull();
  });

  it('resolves an input[type=submit] by its value attribute (a void element has no textContent)', () => {
    document.body.innerHTML = `<input type="submit" id="s" value="Save" /><input type="submit" id="c" value="Cancel" />`;
    expect(findByRole('button[name="Save"]')).toBe(document.getElementById('s'));
    expect(findByRole('button[name="Cancel"]')).toBe(document.getElementById('c'));
  });

  it('resolves an input[type=button] by its value attribute the same way', () => {
    document.body.innerHTML = `<input type="button" id="b" value="Add Row" />`;
    expect(findByRole('button[name="Add Row"]')).toBe(document.getElementById('b'));
  });

  it('resolves a native input[list]-backed field for role "combobox" — its implicit ARIA-in-HTML role', () => {
    document.body.innerHTML = `<input id="city" list="cities" /><datalist id="cities"><option value="Mumbai"></datalist>`;
    expect(findByRole('combobox')).toBe(document.getElementById('city'));
  });
});
