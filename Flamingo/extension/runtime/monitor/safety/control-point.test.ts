// controlPoint is the guard that makes "a coordinate click can never hit
// Submit by accident" a structural guarantee rather than a hope: it always
// re-confirms, via elementFromPoint, that the computed centre point actually
// lands on the control (or a descendant) before handing back coordinates.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { controlPoint } from './control-point.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

function stubRect(el: HTMLElement, rect: Partial<DOMRect>): void {
  el.getBoundingClientRect = () =>
    ({ x: 0, y: 0, width: 100, height: 20, top: 0, left: 0, right: 100, bottom: 20, toJSON: () => ({}), ...rect }) as DOMRect;
}

describe('controlPoint', () => {
  it('returns null when the locator does not resolve', () => {
    expect(controlPoint('#missing')).toBeNull();
  });

  it('returns the centre point when the hit-test confirms it lands on the control', () => {
    document.body.innerHTML = `<button id="save">Save</button>`;
    const el = document.getElementById('save') as HTMLElement;
    stubRect(el, { x: 10, y: 10, width: 80, height: 20, right: 90, bottom: 30 });
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(el);

    expect(controlPoint('#save')).toEqual({ x: 50, y: 20 });
  });

  it('returns null when the point is covered by an unrelated element — never clicks a look-alike', () => {
    document.body.innerHTML = `<button id="save">Save</button><div id="overlay"></div>`;
    const el = document.getElementById('save') as HTMLElement;
    const overlay = document.getElementById('overlay') as HTMLElement;
    stubRect(el, { x: 10, y: 10, width: 80, height: 20, right: 90, bottom: 30 });
    // The stale rect says (50,20), but something else is actually there now.
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(overlay);

    expect(controlPoint('#save')).toBeNull();
  });

  it('returns null for a zero-size (invisible/collapsed) control', () => {
    document.body.innerHTML = `<button id="save">Save</button>`;
    const el = document.getElementById('save') as HTMLElement;
    stubRect(el, { width: 0, height: 0 });

    expect(controlPoint('#save')).toBeNull();
  });

  it('accepts a hit on a DESCENDANT of the control (e.g. an inner label span)', () => {
    document.body.innerHTML = `<button id="save"><span id="label">Save</span></button>`;
    const el = document.getElementById('save') as HTMLElement;
    const inner = document.getElementById('label') as HTMLElement;
    stubRect(el, { x: 10, y: 10, width: 80, height: 20, right: 90, bottom: 30 });
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(inner);

    expect(controlPoint('#save')).toEqual({ x: 50, y: 20 });
  });
});
