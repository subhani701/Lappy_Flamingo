import { describe, it, expect } from 'vitest';
import { checkFormIdentity, type FormIdentity } from './form-identity.js';

const existing = (over: Partial<FormIdentity> = {}): FormIdentity => ({
  formId: 'ar',
  heading: 'Accounts Receivable',
  entryUrl: 'https://portal.example.com/forms/accounts-receivable',
  ...over,
});

describe('checkFormIdentity', () => {
  it('warns nothing when the candidate looks unrelated to every existing form', () => {
    const candidate = { formId: 'shipment', heading: 'New Shipment', entryUrl: 'https://portal.example.com/forms/shipment' };
    expect(checkFormIdentity(candidate, [existing()])).toEqual([]);
  });

  it('warns "reused-formid" when the SAME formId now has a clearly different heading and URL', () => {
    const candidate = { formId: 'ar', heading: 'Add Route', entryUrl: 'https://portal.example.com/forms/add-route' };
    const warnings = checkFormIdentity(candidate, [existing()]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.kind).toBe('reused-formid');
    expect(warnings[0]?.relatedFormId).toBe('ar');
  });

  it('does NOT warn "reused-formid" when the same formId still points at the same URL (a legitimate re-learn)', () => {
    const candidate = { formId: 'ar', heading: 'Accounts Receivable', entryUrl: 'https://portal.example.com/forms/accounts-receivable' };
    expect(checkFormIdentity(candidate, [existing()])).toEqual([]);
  });

  it('does NOT warn "reused-formid" when only the heading changed slightly but the URL matches (a portal relabel)', () => {
    const candidate = { formId: 'ar', heading: "Accounts Receivable's", entryUrl: 'https://portal.example.com/forms/accounts-receivable' };
    expect(checkFormIdentity(candidate, [existing()])).toEqual([]);
  });

  it('warns "fragmented-form" when a DIFFERENT formId matches an existing form\'s URL', () => {
    const candidate = { formId: 'ar2', heading: 'AR (retry)', entryUrl: 'https://portal.example.com/forms/accounts-receivable' };
    const warnings = checkFormIdentity(candidate, [existing()]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.kind).toBe('fragmented-form');
    expect(warnings[0]?.relatedFormId).toBe('ar');
  });

  it('warns "fragmented-form" when a DIFFERENT formId has a near-identical heading, even at a different URL', () => {
    const withDetailedHeading = existing({ heading: 'Consignee Contact Details Form' });
    const candidate = { formId: 'ar3', heading: 'Consignee Contact Details', entryUrl: 'https://portal.example.com/forms/ar-v2' };
    const warnings = checkFormIdentity(candidate, [withDetailedHeading]);
    expect(warnings.some((w) => w.kind === 'fragmented-form' && w.relatedFormId === 'ar')).toBe(true);
  });

  it('ignores query strings and trailing slashes when comparing URLs (same logical route)', () => {
    const candidate = {
      formId: 'ar2',
      heading: 'Something Else Entirely',
      entryUrl: 'https://portal.example.com/forms/accounts-receivable/?recordId=123',
    };
    const warnings = checkFormIdentity(candidate, [existing()]);
    expect(warnings.some((w) => w.kind === 'fragmented-form')).toBe(true);
  });

  it('never warns about a prior identity with no heading and no URL — not enough evidence', () => {
    const candidate = { formId: 'ar', heading: 'Something New', entryUrl: 'https://portal.example.com/forms/new' };
    const blank = existing({ heading: '', entryUrl: '' });
    expect(checkFormIdentity(candidate, [blank])).toEqual([]);
  });
});
