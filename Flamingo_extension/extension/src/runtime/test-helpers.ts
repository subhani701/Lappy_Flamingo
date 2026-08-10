// Test-only helper. jsdom has no layout engine: every element's
// getClientRects()/getBoundingClientRect() reports zero-size, empty results
// by default. A large share of this runtime's safety logic (option panels,
// dialogs, actionability) gates on "is this element actually visible" via
// exactly those two calls, so a test exercising the visible path must stub
// them explicitly — this is that one place to do it, instead of a
// copy-pasted stub in every test file.
export function markVisible(el: Element, rect: Partial<DOMRect> = {}): void {
  const full: DOMRect = {
    x: 0, y: 0, width: 100, height: 20, top: 0, left: 0, right: 100, bottom: 20,
    toJSON() { return this; },
    ...rect,
  };
  Object.defineProperty(el, 'getBoundingClientRect', { value: () => full, configurable: true });
  Object.defineProperty(el, 'getClientRects', { value: () => [full] as unknown as DOMRectList, configurable: true });
}
