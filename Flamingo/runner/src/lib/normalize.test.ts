import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalizeSnapshot, renderForPrompt } from './normalize.js';

// The clean mock CALOGI form: accessible name == visible label, one button.
const SNAPSHOT = `- banner:
  - heading "CALOGI" [level=1]
  - paragraph: dnata Cargo · Air Waybill Booking
- main:
  - heading "Air Waybill" [level=2]
  - text: Master Air Waybill
  - textbox "Master Air Waybill"
  - text: Flight Number
  - textbox "Flight Number"
  - heading "Parties" [level=2]
  - text: Shipper Name
  - textbox "Shipper Name"
  - text: Consignee Name
  - textbox "Consignee Name"
  - heading "Routing" [level=2]
  - text: Airport of Departure
  - combobox "Airport of Departure":
    - option "— select —" [selected]
    - option "DXB — Dubai International"
    - option "HYD — Hyderabad"
  - text: Airport of Destination
  - combobox "Airport of Destination":
    - option "— select —" [selected]
    - option "DXB — Dubai International"
    - option "MAA — Chennai"
  - heading "Cargo" [level=2]
  - text: Number of Pieces
  - spinbutton "Number of Pieces"
  - text: Gross Weight (kg)
  - spinbutton "Gross Weight (kg)"
  - text: Chargeable Weight (kg)
  - spinbutton "Chargeable Weight (kg)"
  - text: Nature and Quantity of Goods
  - textbox "Nature and Quantity of Goods"
  - text: Declared Value for Carriage
  - textbox "Declared Value for Carriage"
  - text: Dangerous Goods
  - checkbox "Dangerous Goods"
  - button "Book"`;

describe('normalizeSnapshot — the clean mock', () => {
  const form = normalizeSnapshot(SNAPSHOT);

  it('extracts all 12 fillable controls', () => {
    expect(form.fields).toHaveLength(12);
  });

  it('gets the control roles right', () => {
    const byName = Object.fromEntries(form.fields.map((f) => [f.name, f.role]));
    expect(byName['Master Air Waybill']).toBe('textbox');
    expect(byName['Airport of Departure']).toBe('combobox');
    expect(byName['Number of Pieces']).toBe('spinbutton');
    expect(byName['Dangerous Goods']).toBe('checkbox');
  });

  it('pairs each control with its visible label', () => {
    const mawb = form.fields.find((f) => f.name === 'Master Air Waybill');
    expect(mawb?.label).toBe('Master Air Waybill'); // label == name here (clean form)
  });

  it('collects combobox options and drops the placeholder', () => {
    const origin = form.fields.find((f) => f.name === 'Airport of Departure');
    expect(origin?.options).toEqual(['DXB — Dubai International', 'HYD — Hyderabad']);
    expect(origin?.options).not.toContain('— select —');
  });

  it('collects the one button as the sole submit candidate', () => {
    expect(form.submitCandidates).toEqual(['Book']);
  });

  it('captures the page sections but not the level-1 title', () => {
    expect(form.sections).toEqual(['Air Waybill', 'Parties', 'Routing', 'Cargo']);
    expect(form.sections).not.toContain('CALOGI');
  });

  it('ignores label-text nodes (they are not controls)', () => {
    const mawbFields = form.fields.filter((f) => f.name === 'Master Air Waybill');
    expect(mawbFields).toHaveLength(1);
  });
});

// The real capture from automation.voltusfreight.net — the form that broke the
// naive normalizer. These are regression tests for the two real-world bugs.
describe('normalizeSnapshot — the real freight form', () => {
  const fixture = fileURLToPath(
    new URL('../../../portals/automation-voltusfreight-net/fixtures/enquiry.aria.txt', import.meta.url),
  );
  const form = normalizeSnapshot(readFileSync(fixture, 'utf8'));

  it('scopes to the form: the nav logo is not a submit candidate', () => {
    expect(form.submitCandidates).not.toContain('Company Logo');
    expect(form.submitCandidates).not.toContain('Home');
  });

  it('scopes to the form: the nav location combobox is not a field', () => {
    // "Ras Al Khaimah" lives in the banner, above the form heading.
    expect(form.fields.some((f) => f.name === 'Ras Al Khaimah' || f.label === 'Ras Al Khaimah')).toBe(false);
  });

  it('keeps the real Submit button as a candidate', () => {
    expect(form.submitCandidates).toContain('Submit');
  });

  it('distinguishes POL from POD via their visible labels', () => {
    // Both are textbox "Country, Port, Airport" — only the label tells them apart.
    const pol = form.fields.find((f) => f.label === 'POL');
    const pod = form.fields.find((f) => f.label === 'POD');
    expect(pol?.name).toBe('Country, Port, Airport');
    expect(pod?.name).toBe('Country, Port, Airport');
    expect(pol).not.toBe(pod);
  });

  it('distinguishes Origin City from Destination City via labels', () => {
    expect(form.fields.some((f) => f.label === 'Origin City')).toBe(true);
    expect(form.fields.some((f) => f.label === 'Destination City')).toBe(true);
  });

  it('labels service checkboxes by their own name, not the previous row', () => {
    // Checkboxes are labelled by trailing text — the naive "preceding text" rule
    // mislabelled each one with the row above (the off-by-one bug).
    const insurance = form.fields.find((f) => f.name === 'Insurance');
    expect(insurance?.role).toBe('checkbox');
    expect(insurance?.label).toBeUndefined(); // identity is the accessible name
    expect(form.fields.some((f) => f.label === 'Add New Service')).toBe(false);
    // all ten service checkboxes present by their real names
    for (const name of ['Insurance', 'Customs Clearance', 'Certification', 'Others', 'Lashing']) {
      expect(form.fields.some((f) => f.role === 'checkbox' && f.name === name)).toBe(true);
    }
  });

  it('opens the form at the Enquiry heading', () => {
    expect(form.sections).toContain('Enquiry');
  });
});

describe('renderForPrompt', () => {
  it('renders the clean form with a submit-candidates list', () => {
    const rendered = renderForPrompt(normalizeSnapshot(SNAPSHOT));
    expect(rendered).toContain('- textbox "Master Air Waybill"');
    expect(rendered).toContain('- combobox "Airport of Departure" — options: DXB');
    expect(rendered).toContain('Submit candidates');
    expect(rendered).toContain('1. "Book"');
  });

  it('shows the accessible name when it differs from the label', () => {
    const rendered = renderForPrompt(
      normalizeSnapshot(readFileSync(
        fileURLToPath(new URL('../../../portals/automation-voltusfreight-net/fixtures/enquiry.aria.txt', import.meta.url)),
        'utf8',
      )),
    );
    // POL renders by its label, with the shared placeholder shown as the a11y name.
    expect(rendered).toContain('- textbox "POL" (accessible name: "Country, Port, Airport")');
  });
});
