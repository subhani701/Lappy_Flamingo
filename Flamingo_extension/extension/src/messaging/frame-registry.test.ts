// frame-registry.ts is the discovery half of reaching a cross-origin
// iframe's own DOM (see its doc comment). These tests pin down the one
// property that actually matters: crossOriginFrames() must surface EXACTLY
// the frames deep-query.ts's contentDocument walk cannot reach — same-origin
// frames excluded (already covered), cross-origin frames included, the top
// frame itself never included.

import { describe, it, expect, beforeEach } from 'vitest';
import { registerFrame, crossOriginFrames, _resetFrameRegistryForTests } from './frame-registry.js';

beforeEach(() => {
  _resetFrameRegistryForTests();
});

describe('crossOriginFrames', () => {
  it('returns empty for a tab with no registered frames at all', () => {
    expect(crossOriginFrames(1)).toEqual([]);
  });

  it('returns empty when only the top frame has announced', () => {
    registerFrame(1, 0, { url: 'https://portal.example.com/form', isTop: true });
    expect(crossOriginFrames(1)).toEqual([]);
  });

  it('excludes a same-origin sub-frame — already reachable via deep-query.ts', () => {
    registerFrame(1, 0, { url: 'https://portal.example.com/form', isTop: true });
    registerFrame(1, 2, { url: 'https://portal.example.com/widget', isTop: false });
    expect(crossOriginFrames(1)).toEqual([]);
  });

  it('includes a cross-origin sub-frame', () => {
    registerFrame(1, 0, { url: 'https://portal.example.com/form', isTop: true });
    registerFrame(1, 3, { url: 'https://widgets.thirdparty.com/embed', isTop: false });
    expect(crossOriginFrames(1)).toEqual([{ frameId: 3, url: 'https://widgets.thirdparty.com/embed' }]);
  });

  it('treats a different port as a different origin (same-origin is scheme+host+port)', () => {
    registerFrame(1, 0, { url: 'https://portal.example.com:8080/form', isTop: true });
    registerFrame(1, 4, { url: 'https://portal.example.com:9090/widget', isTop: false });
    expect(crossOriginFrames(1)).toHaveLength(1);
  });

  it('never includes the top frame itself, even though it trivially "matches its own origin"', () => {
    registerFrame(1, 0, { url: 'https://portal.example.com/form', isTop: true });
    expect(crossOriginFrames(1).some((f) => f.frameId === 0)).toBe(false);
  });

  it('keeps registries for different tabs independent', () => {
    registerFrame(1, 0, { url: 'https://a.example.com/form', isTop: true });
    registerFrame(1, 1, { url: 'https://cross-a.example.net/embed', isTop: false });
    registerFrame(2, 0, { url: 'https://b.example.com/form', isTop: true });

    expect(crossOriginFrames(1)).toHaveLength(1);
    expect(crossOriginFrames(2)).toHaveLength(0);
  });

  it('treats every other frame as a cross-origin candidate when the top frame itself has no real origin (about:blank)', () => {
    // `new URL('about:blank').origin` is the opaque string "null" — it never
    // equals a real origin, so nothing can be PROVEN same-origin relative to
    // it. Erring toward "report as a candidate" rather than silently
    // assuming sameness matches this codebase's anti-silent-drop posture; a
    // genuinely blank/irrelevant frame just returns an empty capture later.
    registerFrame(1, 0, { url: 'about:blank', isTop: true });
    registerFrame(1, 1, { url: 'https://widgets.thirdparty.com/embed', isTop: false });
    expect(crossOriginFrames(1)).toEqual([{ frameId: 1, url: 'https://widgets.thirdparty.com/embed' }]);
  });

  it('re-registering a frameId updates its info rather than duplicating it (a frame re-navigating)', () => {
    registerFrame(1, 0, { url: 'https://portal.example.com/form', isTop: true });
    registerFrame(1, 2, { url: 'https://portal.example.com/widget', isTop: false }); // same-origin at first
    expect(crossOriginFrames(1)).toEqual([]);

    registerFrame(1, 2, { url: 'https://widgets.thirdparty.com/embed', isTop: false }); // then navigates cross-origin
    expect(crossOriginFrames(1)).toEqual([{ frameId: 2, url: 'https://widgets.thirdparty.com/embed' }]);
  });
});
