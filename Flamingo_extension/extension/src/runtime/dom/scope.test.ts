import { describe, it, expect, beforeEach } from 'vitest';
import { markVisible } from '../test-helpers.js';
import { activeRoot } from './scope.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('activeRoot', () => {
  it('is the whole document when no dialog is open', () => {
    expect(activeRoot()).toBe(document);
  });

  it('scopes to the open modal dialog', () => {
    document.body.innerHTML = `<div role="dialog" id="d"></div>`;
    const dialog = document.getElementById('d')!;
    markVisible(dialog);
    expect(activeRoot()).toBe(dialog);
  });

  it('ignores a dialog with no client rects (closed/detached, per getClientRects not offsetParent)', () => {
    document.body.innerHTML = `<div role="dialog" id="d"></div>`;
    // Deliberately NOT marked visible — jsdom's default (empty rects) applies.
    expect(activeRoot()).toBe(document);
  });

  it('picks the topmost (last) dialog when more than one is open', () => {
    document.body.innerHTML = `<div role="dialog" id="first"></div><div role="dialog" id="second"></div>`;
    markVisible(document.getElementById('first')!);
    markVisible(document.getElementById('second')!);
    expect(activeRoot()).toBe(document.getElementById('second'));
  });
});
