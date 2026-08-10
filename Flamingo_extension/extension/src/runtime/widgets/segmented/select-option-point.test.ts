import { describe, it, expect, beforeEach } from 'vitest';
import { markVisible } from '../../test-helpers.js';
import { selectOptionPoint, selectAnyOptionPoint, readSelectedOption } from './select-option-point.js';

beforeEach(() => {
  document.body.innerHTML = '';
  document.elementFromPoint = (() => null) as typeof document.elementFromPoint;
});

function setUpGroup(): { fca: HTMLElement; cif: HTMLElement } {
  document.body.innerHTML = `
    <div>
      <span id="label">Incoterms</span>
      <div id="options">
        <button id="fca">FCA</button>
        <button id="cif" aria-pressed="true">CIF</button>
      </div>
    </div>`;
  document.querySelectorAll('button').forEach((b) => {
    markVisible(b, { x: 0, y: 0, width: 100, height: 20 });
    (b as HTMLElement).scrollIntoView = () => {};
  });
  return { fca: document.getElementById('fca')!, cif: document.getElementById('cif')! };
}

describe('selectOptionPoint', () => {
  it('returns the guarded centre point of the matching tile, scoped to this group', () => {
    const { fca } = setUpGroup();
    document.elementFromPoint = (() => fca) as typeof document.elementFromPoint;
    expect(selectOptionPoint('getByLabel:Incoterms', 'FCA')).toEqual({ x: 50, y: 10 });
  });

  it('returns null when the hit-test lands on something else (a stale rect)', () => {
    const { cif } = setUpGroup();
    document.elementFromPoint = (() => cif) as typeof document.elementFromPoint; // wrong element
    expect(selectOptionPoint('getByLabel:Incoterms', 'FCA')).toBeNull();
  });

  it('returns null when the group label cannot be found', () => {
    document.body.innerHTML = `<div id="options"><button>FCA</button></div>`;
    expect(selectOptionPoint('getByLabel:Incoterms', 'FCA')).toBeNull();
  });

  it('returns null when no option in the group matches the value', () => {
    setUpGroup();
    expect(selectOptionPoint('getByLabel:Incoterms', 'DAP')).toBeNull();
  });
});

describe('selectAnyOptionPoint', () => {
  it('picks a REAL non-active option when the intended value matches nothing (dry-run fallback)', () => {
    const { fca } = setUpGroup();
    document.elementFromPoint = (() => fca) as typeof document.elementFromPoint;
    // CIF is already active — the fallback should prefer the non-active tile (FCA).
    expect(selectAnyOptionPoint('getByLabel:Incoterms')).toEqual({ x: 50, y: 10 });
  });

  it('falls back to the active option if that is the only candidate', () => {
    document.body.innerHTML = `
      <div>
        <span id="label">Incoterms</span>
        <div id="options"><button id="cif" aria-pressed="true">CIF</button></div>
      </div>`;
    const cif = document.getElementById('cif')!;
    markVisible(cif, { x: 0, y: 0, width: 100, height: 20 });
    (cif as HTMLElement).scrollIntoView = () => {};
    document.elementFromPoint = (() => cif) as typeof document.elementFromPoint;
    expect(selectAnyOptionPoint('getByLabel:Incoterms')).toEqual({ x: 50, y: 10 });
  });

  it('returns null when the group label cannot be found', () => {
    document.body.innerHTML = `<div id="options"><button>FCA</button></div>`;
    expect(selectAnyOptionPoint('getByLabel:Incoterms')).toBeNull();
  });

  it('returns null when the group has no option candidates at all', () => {
    document.body.innerHTML = `<div><span id="label">Incoterms</span><div id="options"></div></div>`;
    expect(selectAnyOptionPoint('getByLabel:Incoterms')).toBeNull();
  });
});

describe('readSelectedOption', () => {
  it('reads the active option within the group', () => {
    setUpGroup();
    expect(readSelectedOption('getByLabel:Incoterms')).toEqual({ value: 'CIF', text: 'CIF' });
  });

  it('returns empty when the group label cannot be found', () => {
    document.body.innerHTML = ``;
    expect(readSelectedOption('getByLabel:Incoterms')).toEqual({ value: '', text: '' });
  });
});

// Native <input type="radio"> groups are driven through the SAME select-by-click
// machinery as custom button/tile groups (see option-match.ts's doc comment) —
// the fix for the "each radio becomes its own independent field" gap. These
// prove the group-finding + option-matching + click-point + active-read paths
// all correctly treat the radio INPUT as the option, reading its name from the
// ASSOCIATED LABEL (a radio's own textContent is always empty).
describe('selectOptionPoint / readSelectedOption — native radio groups', () => {
  function setUpRadioGroup(): { male: HTMLInputElement; female: HTMLInputElement } {
    document.body.innerHTML = `
      <div>
        <span id="label">Gender</span>
        <div id="options">
          <label><input type="radio" name="gender" id="male" /> Male</label>
          <label><input type="radio" name="gender" id="female" checked /> Female</label>
        </div>
      </div>`;
    for (const el of Array.from(document.querySelectorAll('input,label'))) {
      markVisible(el, { x: 0, y: 0, width: 100, height: 20 });
      (el as HTMLElement).scrollIntoView = () => {};
    }
    return { male: document.getElementById('male') as HTMLInputElement, female: document.getElementById('female') as HTMLInputElement };
  }

  it('resolves the guarded click point of the radio INPUT matching the wanted label text', () => {
    const { male } = setUpRadioGroup();
    document.elementFromPoint = (() => male) as typeof document.elementFromPoint;
    expect(selectOptionPoint('getByLabel:Gender', 'Male')).toEqual({ x: 50, y: 10 });
  });

  it('reads the checked radio\'s associated label as the active value', () => {
    setUpRadioGroup();
    expect(readSelectedOption('getByLabel:Gender')).toEqual({ value: 'Female', text: 'Female' });
  });

  it('matches a radio option even with no explicit cursor:pointer styling — a radio is unambiguously clickable regardless', () => {
    const { female } = setUpRadioGroup();
    document.elementFromPoint = (() => female) as typeof document.elementFromPoint;
    expect(selectOptionPoint('getByLabel:Gender', 'Female')).toEqual({ x: 50, y: 10 });
  });

  it('returns null when no radio in the group matches the wanted value', () => {
    setUpRadioGroup();
    expect(selectOptionPoint('getByLabel:Gender', 'Other')).toBeNull();
  });
});
