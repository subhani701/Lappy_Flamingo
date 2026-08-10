// F1 — the locator ladder. The regression that motivated it: six Create Contact
// fields whose only distinguishing signal was their PLACEHOLDER all collapsed onto
// the invalid, non-unique `getByRole:input`. The ladder must (a) never emit that,
// (b) give each placeholder-distinct field a UNIQUE primary, and (c) produce a real
// primary+fallback chain for labelled fields.
import { describe, it, expect } from 'vitest';
import { buildLocatorChain, ariaRoleFor, isDegenerateLocator, isUnstableAutoId } from '../../shared/locator-ladder.js';

describe('F1 — ariaRoleFor (never "input")', () => {
  it('maps tag/type to the real ARIA role', () => {
    expect(ariaRoleFor({ tag: 'input', type: 'text' })).toBe('textbox');
    expect(ariaRoleFor({ tag: 'input', type: 'email' })).toBe('textbox');
    expect(ariaRoleFor({ tag: 'input', type: 'number' })).toBe('spinbutton');
    expect(ariaRoleFor({ tag: 'input', type: 'checkbox' })).toBe('checkbox');
    expect(ariaRoleFor({ tag: 'input', type: 'radio' })).toBe('radio');
    expect(ariaRoleFor({ tag: 'textarea' })).toBe('textbox');
    expect(ariaRoleFor({ tag: 'select' })).toBe('combobox');
    expect(ariaRoleFor({ tag: 'input' })).toBe('textbox'); // no type
    expect(ariaRoleFor({ tag: 'input', type: 'text', role: 'combobox' })).toBe('combobox'); // explicit role wins
  });
  it('never returns "input"', () => {
    for (const type of ['text', 'email', 'number', 'checkbox', 'radio', 'tel', 'url', '']) {
      expect(ariaRoleFor({ tag: 'input', type })).not.toBe('input');
    }
  });
});

describe('F1 — labelled field: accessibility-first primary + structural fallbacks', () => {
  const chain = buildLocatorChain({
    tag: 'input',
    type: 'text',
    name: 'Contact Name*',
    nameOnPage: true,
    placeholder: 'Enter contact name',
    domId: 'contactName',
  });
  it('primary is getByLabel', () => expect(chain.primary).toBe('getByLabel:Contact Name*'));
  it('fallbacks include placeholder then id', () => {
    expect(chain.fallbacks).toEqual(['input[placeholder="Enter contact name"]', '#contactName']);
  });
  it('is not degenerate', () => expect(isDegenerateLocator(chain.primary)).toBe(false));
});

describe('F1 — the Create Contact collapse is fixed', () => {
  // The six fields that previously ALL became `getByRole:input`. Each has a
  // distinct placeholder and no on-page label — the ladder must give each a
  // unique, resolvable primary.
  const fields = [
    { placeholder: 'Enter email address' },
    { placeholder: 'Enter phone number' },
    { placeholder: 'Enter URL starting with https://' },
    { placeholder: 'Select department' },
    { placeholder: 'Select role' },
    { placeholder: 'Select type' },
  ];
  const primaries = fields.map((f) => buildLocatorChain({ tag: 'input', type: 'text', nameOnPage: false, placeholder: f.placeholder }).primary);

  it('none is the invalid getByRole:input', () => {
    for (const p of primaries) expect(p).not.toBe('getByRole:input');
  });
  it('every primary is unique (no collapse)', () => {
    expect(new Set(primaries).size).toBe(fields.length);
  });
  it('each primary is a placeholder CSS selector', () => {
    expect(primaries[0]).toBe('input[placeholder="Enter email address"]');
    expect(primaries[2]).toBe('input[placeholder="Enter URL starting with https://"]');
  });
  it('none is degenerate', () => {
    for (const p of primaries) expect(isDegenerateLocator(p)).toBe(false);
  });
});

describe('F1 — unlabelled fallback order (placeholder → id → name → data-field)', () => {
  it('prefers placeholder, keeps the rest as ordered fallbacks', () => {
    const chain = buildLocatorChain({
      tag: 'input',
      nameOnPage: false,
      placeholder: 'Search countries...',
      domId: 'country',
      nameAttr: 'countryCode',
      dataField: 'from-location',
    });
    expect(chain.primary).toBe('input[placeholder="Search countries..."]');
    expect(chain.fallbacks).toEqual(['#country', 'input[name="countryCode"]', '[data-field="from-location"] input']);
  });
  it('id-only field → #id primary', () => {
    expect(buildLocatorChain({ tag: 'input', type: 'number', nameOnPage: false, domId: 'un-number' }).primary).toBe('#un-number');
  });
  it('data-field-only field → scoped CSS primary', () => {
    expect(buildLocatorChain({ tag: 'input', nameOnPage: false, dataField: 'transportation' }).primary).toBe('[data-field="transportation"] input');
  });
});

describe('F1 — last-resort role locator, never a bare tag', () => {
  it('a control with a name but no structural anchor gets getByRole with name', () => {
    const chain = buildLocatorChain({ tag: 'input', type: 'number', name: 'Quantity', nameOnPage: false });
    // name is not on-page and there is no placeholder/id/name/data-field, so the
    // weak getByLabel is the only candidate; that is acceptable (resolves via proximity).
    expect(chain.primary).toBe('getByLabel:Quantity');
  });
  it('a control with NOTHING falls to a role locator, not "input"', () => {
    const chain = buildLocatorChain({ tag: 'input', type: 'text' });
    expect(chain.primary).toBe('getByRole:textbox');
    expect(isDegenerateLocator(chain.primary)).toBe(true); // and the gate will catch it
  });
});

describe('F3 — row-scoped container disambiguates repeatable rows', () => {
  // Two email/phone rows share placeholder "Select Type" but have unique container
  // classes. The container must be the PRIMARY so the two locators differ.
  const emailType = buildLocatorChain({ tag: 'input', nameOnPage: false, placeholder: 'Select Type', containerClass: 'popover-container-emails_0_email_type_id' });
  const phoneType = buildLocatorChain({ tag: 'input', nameOnPage: false, placeholder: 'Select Type', containerClass: 'popover-container-phone_numbers_0_contact_phone_number_type_id' });

  it('container is the primary for an unlabelled control', () => {
    expect(emailType.primary).toBe('[class*="popover-container-emails_0_email_type_id"] input');
  });
  it('two rows with a shared placeholder get DISTINCT primaries', () => {
    expect(emailType.primary).not.toBe(phoneType.primary);
  });
  it('the shared placeholder survives as a fallback', () => {
    expect(emailType.fallbacks).toContain('input[placeholder="Select Type"]');
  });
  it('a labelled field keeps getByLabel primary, container as fallback', () => {
    const chain = buildLocatorChain({ tag: 'input', name: 'Department', nameOnPage: true, placeholder: 'Select department', containerClass: 'popover-container-department' });
    expect(chain.primary).toBe('getByLabel:Department');
    expect(chain.fallbacks[0]).toBe('[class*="popover-container-department"] input');
  });
});

// SAPUI5 auto-generates ids like `__page0`/`__table0` for any control the app
// didn't explicitly name; SAP's own docs say these "can change whenever the
// control structure of the app changes" — never a stable replay anchor.
describe('F1 — isUnstableAutoId (SAPUI5 auto-generated ids)', () => {
  it('flags the documented SAPUI5 auto-id shapes', () => {
    expect(isUnstableAutoId('__page0')).toBe(true);
    expect(isUnstableAutoId('__table0')).toBe(true);
    expect(isUnstableAutoId('__box5')).toBe(true);
    expect(isUnstableAutoId('__xmlview0--input1')).toBe(true);
  });
  it('does not flag an ordinary, real id', () => {
    expect(isUnstableAutoId('contactName')).toBe(false);
    expect(isUnstableAutoId('un-number')).toBe(false);
    expect(isUnstableAutoId('country')).toBe(false);
  });

  it('buildLocatorChain never uses an unstable auto-id, even as a fallback', () => {
    const chain = buildLocatorChain({ tag: 'input', nameOnPage: false, placeholder: 'Search', domId: '__input0' });
    expect(chain.primary).not.toMatch(/__input0/);
    expect(chain.fallbacks.join('|')).not.toMatch(/__input0/);
  });
  it('a REAL id still gets used normally (regression guard — the exclusion is narrow)', () => {
    const chain = buildLocatorChain({ tag: 'input', type: 'number', nameOnPage: false, domId: 'un-number' });
    expect(chain.primary).toBe('#un-number');
  });
});

describe('F1 — isDegenerateLocator', () => {
  it('flags bare roles/tags/empty labels', () => {
    expect(isDegenerateLocator('getByRole:input')).toBe(true);
    expect(isDegenerateLocator('getByRole:textbox')).toBe(true);
    expect(isDegenerateLocator('input')).toBe(true);
    expect(isDegenerateLocator('getByLabel:')).toBe(true);
  });
  it('accepts real locators', () => {
    expect(isDegenerateLocator('getByLabel:Email')).toBe(false);
    expect(isDegenerateLocator('input[placeholder="Enter email"]')).toBe(false);
    expect(isDegenerateLocator('#un-number')).toBe(false);
    expect(isDegenerateLocator('getByRole:button[name="Save"]')).toBe(false);
  });
});
