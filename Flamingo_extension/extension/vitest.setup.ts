// jsdom's MouseEvent/PointerEvent constructors reject `{ view: window }` with
// "member view is not of type Window" even when `view === window ===
// globalThis` — a known jsdom WebIDL brand-check limitation in a Node test
// environment, not a real-browser behavior (a real Window instance passes
// this check natively). The runtime code under test correctly and
// necessarily passes `view: window` (real widgets inspect `event.view`), so
// the fix belongs here, in the test harness, never in production code: strip
// `view` before delegating to the real constructor, then reattach it via
// `defineProperty`, bypassing the broken validation without changing what
// `event.view` reads back as.
function patchViewValidation<E extends typeof Event>(Ctor: E): E {
  return class extends (Ctor as unknown as typeof MouseEvent) {
    constructor(type: string, init?: MouseEventInit | PointerEventInit) {
      const { view, ...rest } = init ?? {};
      super(type, rest);
      if (view !== undefined) Object.defineProperty(this, 'view', { value: view, configurable: true });
    }
  } as unknown as E;
}

globalThis.MouseEvent = patchViewValidation(globalThis.MouseEvent);
if (typeof globalThis.PointerEvent === 'function') {
  globalThis.PointerEvent = patchViewValidation(globalThis.PointerEvent as unknown as typeof MouseEvent) as unknown as typeof PointerEvent;
}

// jsdom does not implement the global `CSS` object at all (real browsers
// have had `CSS.escape` for years). `learn/capture.ts` uses it to build a
// safe `label[for="..."]` selector from an arbitrary element id. This is a
// simplified stand-in (escape every non-word/hyphen character), not the full
// CSSOM serialize-an-identifier algorithm — good enough for test ids, which
// are always simple tokens; real browsers use their own correct native
// implementation, so this only ever affects the test run, never production.
if (typeof globalThis.CSS === 'undefined') {
  (globalThis as unknown as { CSS: { escape(value: string): string } }).CSS = {
    escape(value: string): string {
      return String(value).replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);
    },
  };
}
