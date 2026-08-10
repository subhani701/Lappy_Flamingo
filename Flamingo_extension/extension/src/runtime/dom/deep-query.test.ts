import { describe, it, expect, beforeEach } from 'vitest';
import { deepQuerySelectorAll, deepQuerySelector } from './deep-query.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('deepQuerySelectorAll', () => {
  it('finds a plain light-DOM match with no shadow/iframe involved', () => {
    document.body.innerHTML = `<input id="w" />`;
    expect(deepQuerySelectorAll(document, '#w')).toEqual([document.getElementById('w')]);
  });

  it('finds an element inside one open shadow root', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<input id="hidden-input" />`;
    const found = deepQuerySelectorAll(document, '#hidden-input');
    expect(found).toEqual([root.getElementById('hidden-input')]);
  });

  it('finds an element inside a shadow root nested inside another shadow root', () => {
    const outerHost = document.createElement('div');
    document.body.appendChild(outerHost);
    const outerRoot = outerHost.attachShadow({ mode: 'open' });
    const innerHost = document.createElement('div');
    outerRoot.appendChild(innerHost);
    const innerRoot = innerHost.attachShadow({ mode: 'open' });
    innerRoot.innerHTML = `<input id="deep-input" />`;
    const found = deepQuerySelectorAll(document, '#deep-input');
    expect(found).toEqual([innerRoot.getElementById('deep-input')]);
  });

  it('does NOT find anything inside a closed shadow root', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<input id="closed-input" />`;
    expect(deepQuerySelectorAll(document, '#closed-input')).toEqual([]);
  });

  it('finds an element inside a same-origin iframe', () => {
    const iframe = document.createElement('iframe');
    document.body.appendChild(iframe);
    const idoc = iframe.contentDocument!;
    idoc.body.innerHTML = `<input id="in-frame" />`;
    const found = deepQuerySelectorAll(document, '#in-frame');
    expect(found).toEqual([idoc.getElementById('in-frame')]);
  });

  it('de-duplicates when the same element would otherwise be matched twice', () => {
    document.body.innerHTML = `<div id="a" class="x"></div>`;
    const found = deepQuerySelectorAll(document, '#a, .x');
    expect(found).toEqual([document.getElementById('a')]);
  });

  it('returns an empty array when nothing matches anywhere', () => {
    expect(deepQuerySelectorAll(document, '#nope')).toEqual([]);
  });
});

describe('deepQuerySelector', () => {
  it('finds the element inside a shadow root, matching the "all" variant', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<input id="w" />`;
    expect(deepQuerySelector(document, '#w')).toBe(root.getElementById('w'));
  });

  it('returns null when nothing matches', () => {
    expect(deepQuerySelector(document, '#nope')).toBeNull();
  });
});
