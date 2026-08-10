import { describe, it, expect, beforeEach } from 'vitest';
import { findOtpBoxes, fillOtpGroup, readOtpGroup } from './otp-group.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

function setUpGroup(): void {
  document.body.innerHTML = `
    <div>
      <span id="label">Verification Code</span>
      <div id="boxes">
        <input maxlength="1" id="b1" />
        <input maxlength="1" id="b2" />
        <input maxlength="1" id="b3" />
        <input maxlength="1" id="b4" />
      </div>
    </div>`;
}

describe('findOtpBoxes', () => {
  it('finds the group\'s boxes in DOM order via its label', () => {
    setUpGroup();
    const boxes = findOtpBoxes('getByLabel:Verification Code');
    expect(boxes.map((b) => b.id)).toEqual(['b1', 'b2', 'b3', 'b4']);
  });

  it('also recognises autocomplete="one-time-code" boxes, not only maxlength', () => {
    document.body.innerHTML = `
      <span id="label">Code</span>
      <div>
        <input autocomplete="one-time-code" id="b1" />
        <input autocomplete="one-time-code" id="b2" />
        <input autocomplete="one-time-code" id="b3" />
      </div>`;
    const boxes = findOtpBoxes('getByLabel:Code');
    expect(boxes).toHaveLength(3);
  });

  it('returns empty when the group label cannot be found', () => {
    expect(findOtpBoxes('getByLabel:Nope')).toEqual([]);
  });

  it('ignores an ordinary input that happens to be a lone neighbour (fewer than 3 boxes)', () => {
    document.body.innerHTML = `<span id="label">Code</span><div><input maxlength="1" id="b1" /></div>`;
    expect(findOtpBoxes('getByLabel:Code')).toEqual([]);
  });
});

describe('fillOtpGroup / readOtpGroup', () => {
  it('distributes one character per box, left to right, and reads it back', () => {
    setUpGroup();
    expect(fillOtpGroup('getByLabel:Verification Code', '1234')).toBe(true);
    expect((document.getElementById('b1') as HTMLInputElement).value).toBe('1');
    expect((document.getElementById('b2') as HTMLInputElement).value).toBe('2');
    expect((document.getElementById('b3') as HTMLInputElement).value).toBe('3');
    expect((document.getElementById('b4') as HTMLInputElement).value).toBe('4');
    expect(readOtpGroup('getByLabel:Verification Code')).toBe('1234');
  });

  it('announces the change on every box so a framework observing input events notices', () => {
    setUpGroup();
    let events = 0;
    for (const id of ['b1', 'b2', 'b3', 'b4']) {
      document.getElementById(id)!.addEventListener('input', () => events++);
    }
    fillOtpGroup('getByLabel:Verification Code', '1234');
    expect(events).toBe(4);
  });

  it('returns false when the group cannot be found', () => {
    expect(fillOtpGroup('getByLabel:Nope', '1234')).toBe(false);
  });

  it('leaves trailing boxes empty when the value is shorter than the box count', () => {
    setUpGroup();
    fillOtpGroup('getByLabel:Verification Code', '12');
    expect((document.getElementById('b3') as HTMLInputElement).value).toBe('');
    expect((document.getElementById('b4') as HTMLInputElement).value).toBe('');
  });
});
