// Frame registry — the discovery half of reaching a CROSS-ORIGIN iframe's
// own DOM from the extension.
//
// manifest.json declares `all_frames: true`, so Chrome injects a SEPARATE
// instance of content.ts directly inside every frame on the page, including
// cross-origin ones — the browser puts the script there itself, so it is not
// bound by the same-origin policy the way `iframe.contentDocument` (from the
// PARENT frame's script) is. Each instance announces itself here
// (background.ts's FRAME_ANNOUNCE handler → registerFrame) with no extra
// permission needed: `sender.frameId` is populated by Chrome on every
// content-script message, with no `webNavigation` grant required.
//
// A shared module (owned by neither background.ts nor the orchestrator):
// background.ts registers announcements into it; messaging/learn-bridge.ts
// queries + sends to frames on the orchestrator's behalf. orchestrator.ts
// must never import from background.ts (background.ts already imports FROM
// orchestrator.ts — a back-reference would be circular) — routing both
// through this leaf module avoids that entirely.
//
// crossOriginFrames() deliberately surfaces ONLY frames that are cross-origin
// relative to the tab's top frame. Same-origin iframes are already fully
// reachable from the top frame via runtime/dom/deep-query.ts's
// `contentDocument` walk — querying them again here would double-count every
// control the top frame's own traversal already captured.
//
// Built without live evidence that any real target actually HAS a
// cross-origin iframe worth reaching (see docs/design/sapcapture.md's Phase
// S0 — `npm run sap-recon` answers that for a specific target). Kept purely
// in-memory and additive for exactly that reason: cheap to have sit unused,
// cheap to delete if recon later shows no real target needs it, and it
// changes no existing behavior at all when no cross-origin frame is present.

export interface FrameInfo {
  url: string;
  isTop: boolean;
}

const frameRegistry = new Map<number, Map<number, FrameInfo>>();

export function registerFrame(tabId: number, frameId: number, info: FrameInfo): void {
  let byFrame = frameRegistry.get(tabId);
  if (!byFrame) {
    byFrame = new Map();
    frameRegistry.set(tabId, byFrame);
  }
  byFrame.set(frameId, info);
}

// The origin comparison that decides "does deep-query.ts's contentDocument
// walk already reach this frame, or is it genuinely out of that reach."
function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false; // an unparseable URL (about:blank, a not-yet-navigated frame) is never treated as reachable
  }
}

// Every registered frame for this tab that is CROSS-ORIGIN relative to the
// top frame. A frame that hasn't announced itself yet (very recent
// navigation) simply isn't in the list — capture is best-effort against
// whatever has announced by the time it's asked, never a blocking wait for a
// frame that might not exist.
export function crossOriginFrames(tabId: number): Array<{ frameId: number; url: string }> {
  const byFrame = frameRegistry.get(tabId);
  if (!byFrame) return [];
  const top = [...byFrame.values()].find((f) => f.isTop);
  if (!top) return [];
  const out: Array<{ frameId: number; url: string }> = [];
  for (const [frameId, info] of byFrame) {
    if (info.isTop) continue;
    if (!sameOrigin(info.url, top.url)) out.push({ frameId, url: info.url });
  }
  return out;
}

// A message to ONE specific frame — targets a sub-frame's own content-script
// instance directly, rather than the implicit frameId:0 (top frame only)
// background.ts's sendToTab() uses.
export function sendToFrame(tabId: number, frameId: number, message: unknown): Promise<unknown> {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, message, { frameId }, (reply: unknown) => {
      if (chrome.runtime.lastError) return resolve(null);
      resolve(reply);
    });
  });
}

// Test-only: reset all registered frames between test cases.
export function _resetFrameRegistryForTests(): void {
  frameRegistry.clear();
}
