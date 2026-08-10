# locator/

**Problem this solves:** turn a recipe's locator string into the DOM element it
names, on a portal that provides almost none of the accessibility metadata
Playwright's own `getByLabel`/`getByRole` were designed around (labels with no
`for`, no wrapping, no `aria-labelledby`).

## Key files

- **`resolve.ts`** — the entry point. `resolveOne` dispatches a locator by its
  `strategy:value` prefix (or treats it as a plain CSS selector);
  `resolveChain` walks a locator's fallback list in order. Read this first.
- **`by-label.ts`** — `findByLabel`, the fallback this runtime leans on
  hardest. Three passes: proper association → proximity → tail-match, then a
  final `aria-label` check. The tail-match pass exists because the aria
  snapshot sometimes merges a neighbour's trailing words onto a field's real
  label ("Delivery Shipment Type" where the actual `<label>` is just "Shipment
  Type") — it's word-bounded and directional specifically so it can't
  accidentally match an unrelated short label.
- **`by-role.ts`** — `findByRole`, ARIA role (+ optional accessible name) →
  element, with native-element mappings so `getByRole:heading` finds a real
  `<h2>`.

## What must never be changed casually

- The **pass order** in `findByLabel` (exact → tail → aria-label). Reordering
  it changes which field a merged/noisy label resolves to.
- Resolution is scoped through `activeRoot()` (`../dom/active-root.ts`) in
  both files — removing that scoping is what previously let a query resolve a
  field on the background page behind the modal.
