// messagingDomBridge is the extension's half of the transport-parity contract
// (see runner/src/trusted-input.test.ts for the runner's mirror of this same
// proof): the SAME shared/widget-strategies.ts DomBridge interface, carried
// over chrome.tabs.sendMessage instead of page.evaluate. What matters here is
// narrow but load-bearing: a RowScope passed into a DomBridge call must reach
// the outgoing message unchanged — content.ts's dispatch (proven separately in
// the full extension suite) takes it from there. A dropped `scope` field here
// would silently un-scope a RepeatGroup field write with no type error, since
// the message object itself is untyped JSON.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { messagingDomBridge } from './dom-bridge.js';
import type { RowScope } from '../../../shared/widget-strategies.js';

const SCOPE: RowScope = { rowLocator: { primary: 'css:tr', fallbacks: [] }, rowIndex: 2 };

let sent: Array<Record<string, unknown>> = [];

beforeEach(() => {
  sent = [];
  (globalThis as unknown as { chrome: unknown }).chrome = {
    tabs: {
      sendMessage: (_tabId: number, message: Record<string, unknown>, cb: (reply: unknown) => void) => {
        sent.push(message);
        cb(undefined);
      },
    },
    runtime: { lastError: undefined },
  };
});

describe('messagingDomBridge — scope forwarding', () => {
  it('rectOf includes the scope on the outgoing message', async () => {
    await messagingDomBridge(1).rectOf('getByLabel:Qty', SCOPE);
    expect(sent[0]).toMatchObject({ type: 'DOM_RECT_OF', arg: 'getByLabel:Qty', scope: SCOPE });
  });

  it('controlPoint includes the scope on the outgoing message', async () => {
    await messagingDomBridge(1).controlPoint('getByLabel:Qty', SCOPE);
    expect(sent[0]).toMatchObject({ type: 'DOM_CONTROL_POINT', arg: 'getByLabel:Qty', scope: SCOPE });
  });

  it('readControl includes the scope on the outgoing message', async () => {
    await messagingDomBridge(1).readControl('getByLabel:Qty', SCOPE);
    expect(sent[0]).toMatchObject({ type: 'DOM_READ_CONTROL', arg: 'getByLabel:Qty', scope: SCOPE });
  });

  it('clearControl includes the scope on the outgoing message', async () => {
    await messagingDomBridge(1).clearControl('getByLabel:Qty', SCOPE);
    expect(sent[0]).toMatchObject({ type: 'DOM_CLEAR_CONTROL', arg: 'getByLabel:Qty', scope: SCOPE });
  });

  it('focusedInScope includes the scope on the outgoing message', async () => {
    await messagingDomBridge(1).focusedInScope(SCOPE);
    expect(sent[0]).toMatchObject({ type: 'DOM_FOCUSED_IN_SCOPE', scope: SCOPE });
  });

  it('selectOptionPoint includes the scope on the outgoing message', async () => {
    await messagingDomBridge(1).selectOptionPoint('getByLabel:Incoterms', 'FOB', SCOPE);
    expect(sent[0]).toMatchObject({ type: 'DOM_SELECT_POINT', arg: 'getByLabel:Incoterms', value: 'FOB', scope: SCOPE });
  });

  it('readSelected includes the scope on the outgoing message', async () => {
    await messagingDomBridge(1).readSelected('getByLabel:Incoterms', SCOPE);
    expect(sent[0]).toMatchObject({ type: 'DOM_READ_SELECTED', arg: 'getByLabel:Incoterms', scope: SCOPE });
  });

  it('setMultiSelect / fillOtpGroup / readOtpGroup include the scope on the outgoing message', async () => {
    const dom = messagingDomBridge(1);
    await dom.setMultiSelect!('getByLabel:Tags', ['Red'], SCOPE);
    await dom.fillOtpGroup!('getByLabel:Code', '1234', SCOPE);
    await dom.readOtpGroup!('getByLabel:Code', SCOPE);
    expect(sent[0]).toMatchObject({ type: 'DOM_SET_MULTI_SELECT', scope: SCOPE });
    expect(sent[1]).toMatchObject({ type: 'DOM_FILL_OTP_GROUP', scope: SCOPE });
    expect(sent[2]).toMatchObject({ type: 'DOM_READ_OTP_GROUP', scope: SCOPE });
  });

  it('countRowContainers sends the rowLocator and resolves the live count', async () => {
    (globalThis as unknown as { chrome: { tabs: { sendMessage: unknown } } }).chrome.tabs.sendMessage = (
      _tabId: number,
      message: Record<string, unknown>,
      cb: (reply: unknown) => void,
    ) => {
      sent.push(message);
      cb(3);
    };
    const n = await messagingDomBridge(1).countRowContainers(SCOPE.rowLocator);
    expect(sent[0]).toMatchObject({ type: 'DOM_COUNT_ROW_CONTAINERS', rowLocator: SCOPE.rowLocator });
    expect(n).toBe(3);
  });

  it('every scope-carrying method still works with scope omitted (flat-step call, unchanged behavior)', async () => {
    await messagingDomBridge(1).controlPoint('getByLabel:POL');
    expect(sent[0]).toMatchObject({ type: 'DOM_CONTROL_POINT', arg: 'getByLabel:POL', scope: undefined });
  });
});
