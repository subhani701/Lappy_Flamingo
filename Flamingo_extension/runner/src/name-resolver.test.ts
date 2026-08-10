import { describe, it, expect } from 'vitest';
import { resolveName, disambiguate, isGeneric, containerToken, type NameEvidence } from '../../shared/name-resolver.js';

describe('F3.1 — container-class naming (fixes the Role gap)', () => {
  it('containerToken derives a clean word (strips prefix, _id, row index)', () => {
    expect(containerToken('popover-container-role')).toBe('role');
    expect(containerToken('popover-container-department')).toBe('department');
    expect(containerToken('popover-container-emails_0_email_type_id')).toBe('emails email type');
  });

  it('a SECTION-CONTAMINATED name is replaced by the container token', () => {
    // The exact live failure: Role resolved to "Professional Information Information"
    // (section title bled in). Its container says popover-container-role.
    const r = resolveName({ section: 'Professional Information', proximity: 'Professional Information Information', containerClass: 'popover-container-role' });
    expect(r.name).toBe('Role');
    expect(r.source).toBe('container');
  });

  it('does NOT override a clean genuine label', () => {
    const r = resolveName({ proximity: 'Department', containerClass: 'popover-container-department' });
    expect(r.name).toBe('Department');
    expect(r.source).toBe('proximity'); // container did not fire — name was already good
  });

  it('a generic name with a container token uses the token', () => {
    const r = resolveName({ ariaLabel: 'Dropdown', containerClass: 'popover-container-role' });
    expect(r.name).toBe('Role');
    expect(r.source).toBe('container');
  });
});

describe('isGeneric', () => {
  it('rejects widget words, single chars, pure punctuation', () => {
    for (const s of ['Dropdown', 'Select', 'Button', '×', 'x', '-', '--', ':', ' ', '']) expect(isGeneric(s)).toBe(true);
  });
  it('accepts real labels', () => {
    for (const s of ['Country of Origin', 'IMO Class', 'Length']) expect(isGeneric(s)).toBe(false);
  });
});

describe('resolveName — evidence fusion', () => {
  it('prefers aria-labelledby over placeholder', () => {
    const r = resolveName({ ariaLabelledby: 'Country of Origin', placeholder: 'Select a country' });
    expect(r.name).toBe('Country of Origin');
    expect(r.source).toBe('aria-labelledby');
  });

  it('a generic aria-label ("Dropdown") falls back to the section', () => {
    const r = resolveName({ ariaLabel: 'Dropdown', section: 'Country of Origin' });
    expect(r.name).toBe('Country of Origin');
    expect(r.source).toBe('section');
  });

  it('a bare separator proximity ("×") never wins — uses section', () => {
    const r = resolveName({ proximity: '×', section: 'Oversized Cargo' });
    expect(r.name).toBe('Oversized Cargo');
  });

  it('decomposes a grouped input by its token (L of "L × B × H")', () => {
    const r = resolveName({ group: { label: 'Dimensions', index: 0, count: 3, token: 'L' }, proximity: '×' });
    expect(r.name).toBe('Dimensions L');
    expect(r.source).toBe('group');
  });

  it('falls to placeholder only when nothing better exists', () => {
    const r = resolveName({ placeholder: 'Choose sea carriers' });
    expect(r.name).toBe('Choose sea carriers');
    expect(r.source).toBe('placeholder');
  });

  it('uses a table/grid column header', () => {
    const r = resolveName({ tableHeader: 'Container Quantity', proximity: '×' });
    expect(r.name).toBe('Container Quantity');
    expect(r.source).toBe('table-header');
  });
});

describe('disambiguate — duplicate names', () => {
  it('distinguishes duplicates by their differing section', () => {
    const items = [
      { ev: { section: 'Perishable' } as NameEvidence, resolved: { name: 'Temperature Regime', confidence: 0.5, source: 's' } },
      { ev: { section: 'Temperature' } as NameEvidence, resolved: { name: 'Temperature Regime', confidence: 0.5, source: 's' } },
    ];
    const out = disambiguate(items);
    expect(out[0]!.name).toBe('Temperature Regime (Perishable)');
    expect(out[1]!.name).toBe('Temperature Regime (Temperature)');
  });

  it('falls to ordinals when the context is identical', () => {
    const items = [
      { ev: {} as NameEvidence, resolved: { name: 'Humidity', confidence: 0.5, source: 's' } },
      { ev: {} as NameEvidence, resolved: { name: 'Humidity', confidence: 0.5, source: 's' } },
    ];
    const out = disambiguate(items);
    expect(out.map((r) => r.name)).toEqual(['Humidity 1', 'Humidity 2']);
  });

  it('leaves unique names untouched', () => {
    const items = [{ ev: {} as NameEvidence, resolved: { name: 'Email', confidence: 0.9, source: 's' } }];
    expect(disambiguate(items)[0]!.name).toBe('Email');
  });
});
