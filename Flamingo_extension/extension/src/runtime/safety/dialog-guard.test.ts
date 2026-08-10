import { describe, it, expect, beforeEach } from 'vitest';
import { markVisible } from '../test-helpers.js';
import { dismissOverlays, dialogCount, closeStrayDialog } from './dialog-guard.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('dialogCount', () => {
  it('counts only VISIBLE modal dialogs', () => {
    document.body.innerHTML = `<div role="dialog" id="a"></div><div role="dialog" id="b"></div>`;
    markVisible(document.getElementById('a')!);
    // "b" is left with jsdom's default (empty) rects — i.e. not visible.
    expect(dialogCount()).toBe(1);
  });

  it('is zero when no dialog is open', () => {
    expect(dialogCount()).toBe(0);
  });
});

describe('dismissOverlays', () => {
  it('returns false when no dropdown/popover is open', () => {
    document.body.innerHTML = `<div role="dialog" id="d"></div>`;
    markVisible(document.getElementById('d')!);
    expect(dismissOverlays()).toBe(false);
  });

  it('clicks a neutral point inside the active dialog — never Escape, never outside it', () => {
    document.body.innerHTML = `
      <div role="dialog" id="d"><h2 id="heading">Booking</h2></div>
      <div role="listbox" id="open"><div role="option">x</div></div>`;
    markVisible(document.getElementById('d')!);
    const heading = document.getElementById('heading')!;
    markVisible(heading, { width: 200, height: 30 });
    markVisible(document.getElementById('open')!, { width: 150, height: 100 });
    markVisible(document.querySelector('[role="option"]')!, { width: 150, height: 20 });
    let clicksOnHeading = 0;
    heading.addEventListener('click', () => clicksOnHeading++);
    expect(dismissOverlays()).toBe(true);
    expect(clicksOnHeading).toBe(1);
  });
});

describe('closeStrayDialog', () => {
  it('is a no-op when the only open dialog is the protected form itself', () => {
    document.body.innerHTML = `<div role="dialog" id="form"><input id="ready" /></div>`;
    markVisible(document.getElementById('form')!);
    expect(closeStrayDialog('#ready')).toBe(false);
  });

  it('closes a stray creation dialog via its Cancel button, never touching the protected form', () => {
    document.body.innerHTML = `
      <div role="dialog" id="form"><input id="ready" /></div>
      <div role="dialog" id="stray"><button id="cancel">Cancel</button></div>`;
    markVisible(document.getElementById('form')!);
    markVisible(document.getElementById('stray')!);
    const cancel = document.getElementById('cancel')!;
    markVisible(cancel);
    cancel.scrollIntoView = () => {};
    let clicked = false;
    cancel.addEventListener('click', () => { clicked = true; });
    expect(closeStrayDialog('#ready')).toBe(true);
    expect(clicked).toBe(true);
  });

  it('falls back to an aria-label close/cancel/dismiss icon when there is no worded button', () => {
    document.body.innerHTML = `
      <div role="dialog" id="form"><input id="ready" /></div>
      <div role="dialog" id="stray"><button id="icon" aria-label="Close dialog"></button></div>`;
    markVisible(document.getElementById('form')!);
    markVisible(document.getElementById('stray')!);
    const icon = document.getElementById('icon')!;
    markVisible(icon);
    icon.scrollIntoView = () => {};
    let clicked = false;
    icon.addEventListener('click', () => { clicked = true; });
    expect(closeStrayDialog('#ready')).toBe(true);
    expect(clicked).toBe(true);
  });

  it('returns false when no dialog is open at all', () => {
    expect(closeStrayDialog('#ready')).toBe(false);
  });
});
