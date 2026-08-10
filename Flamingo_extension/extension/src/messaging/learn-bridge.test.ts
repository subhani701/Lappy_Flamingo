// The cross-origin-frame methods on messagingLearnBridge are thin wrappers
// over frame-registry.ts (already unit-tested for the actual same/cross-origin
// logic) — what matters here is that the bridge correctly plumbs a real tabId
// through to the registry, and that extractControlsInFrame/discoverTriggersInFrame
// degrade to a harmless default (never reject) when a frame has torn down,
// matching the *Checked methods' posture elsewhere in this file.
import { describe, it, expect, beforeEach } from 'vitest';
import { messagingLearnBridge } from './learn-bridge.js';
import { registerFrame, _resetFrameRegistryForTests } from './frame-registry.js';

let sentMessages: Array<{ tabId: number; message: unknown; options?: { frameId?: number } }> = [];

beforeEach(() => {
  _resetFrameRegistryForTests();
  sentMessages = [];
  (globalThis as unknown as { chrome: unknown }).chrome = {
    tabs: {
      sendMessage: (
        tabId: number,
        message: unknown,
        optionsOrCallback: { frameId?: number } | ((reply: unknown) => void),
        maybeCallback?: (reply: unknown) => void,
      ) => {
        const hasOptions = typeof optionsOrCallback !== 'function';
        const options = hasOptions ? (optionsOrCallback as { frameId?: number }) : undefined;
        const callback = (hasOptions ? maybeCallback : optionsOrCallback) as (reply: unknown) => void;
        sentMessages.push({ tabId, message, options });
        callback(undefined);
      },
    },
    runtime: { lastError: undefined },
  };
});

describe('messagingLearnBridge — cross-origin frame reach', () => {
  it('crossOriginFrames() returns exactly what the frame registry has for this tab', async () => {
    registerFrame(7, 0, { url: 'https://portal.example.com/form', isTop: true });
    registerFrame(7, 2, { url: 'https://widgets.thirdparty.com/embed', isTop: false });

    const frames = await messagingLearnBridge(7).crossOriginFrames();
    expect(frames).toEqual([{ frameId: 2, url: 'https://widgets.thirdparty.com/embed' }]);
  });

  it('crossOriginFrames() is scoped per tab', async () => {
    registerFrame(7, 0, { url: 'https://a.example.com/form', isTop: true });
    registerFrame(7, 1, { url: 'https://cross.example.net/embed', isTop: false });
    registerFrame(8, 0, { url: 'https://b.example.com/form', isTop: true });

    expect(await messagingLearnBridge(7).crossOriginFrames()).toHaveLength(1);
    expect(await messagingLearnBridge(8).crossOriginFrames()).toHaveLength(0);
  });

  it('extractControlsInFrame sends LEARN_EXTRACT scoped to the given frameId', async () => {
    await messagingLearnBridge(7).extractControlsInFrame(3);
    expect(sentMessages[0]).toMatchObject({ tabId: 7, message: { type: 'LEARN_EXTRACT' }, options: { frameId: 3 } });
  });

  it('extractControlsInFrame degrades to an empty array, never rejects, when the frame is gone', async () => {
    (globalThis as unknown as { chrome: { tabs: { sendMessage: unknown }; runtime: { lastError: unknown } } }).chrome = {
      tabs: {
        sendMessage: (_tabId: number, _message: unknown, _options: unknown, callback: (reply: unknown) => void) => callback(undefined),
      },
      runtime: { lastError: { message: 'tab was closed' } },
    };
    await expect(messagingLearnBridge(7).extractControlsInFrame(3)).resolves.toEqual([]);
  });

  it('discoverTriggersInFrame sends LEARN_TRIGGERS scoped to the given frameId', async () => {
    await messagingLearnBridge(7).discoverTriggersInFrame(5);
    expect(sentMessages[0]).toMatchObject({ tabId: 7, message: { type: 'LEARN_TRIGGERS' }, options: { frameId: 5 } });
  });

  it('discoverTriggersInFrame degrades to an empty TriggerDiscovery, never rejects, when the frame is gone', async () => {
    (globalThis as unknown as { chrome: { tabs: { sendMessage: unknown }; runtime: { lastError: unknown } } }).chrome = {
      tabs: {
        sendMessage: (_tabId: number, _message: unknown, _options: unknown, callback: (reply: unknown) => void) => callback(undefined),
      },
      runtime: { lastError: { message: 'tab was closed' } },
    };
    await expect(messagingLearnBridge(7).discoverTriggersInFrame(5)).resolves.toEqual({ triggers: [], excluded: [] });
  });
});
