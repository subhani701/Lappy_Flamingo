# locator/ — turning a recipe locator string into an element

## What problem this solves

A recipe never stores a live DOM reference — it stores a string like
`getByLabel:Gross Weight` or `getByLabelNth:Accounting|2`. Something has to
turn that string back into the actual element on THIS page, on THIS run,
possibly after the portal's markup has drifted. That's all this folder does.

## Important files

- `resolve.ts` — the entry point. `resolveOne` dispatches on the locator's
  prefix (`getByLabel:` / `getByLabelNth:` / `getByRole:` / bare CSS).
  `resolveChain` tries a locator's `primary`, then each `fallback` in order,
  and reports whether a fallback was needed (`usedFallback` — a signal of
  drift even when the run still succeeds). `resolve` is the public,
  single-locator version other packages call directly.
- `by-label.ts` — resolves by VISIBLE label text. This portal has no proper
  `for`/aria association, so resolution falls back to proximity: the nearest
  control inside the label's small enclosing container. `findByLabelNth`
  handles repeated fields (e.g. four "Accounting" rows sharing one on-page
  label) by picking the k-th match in document order.
- `by-role.ts` — resolves by ARIA role (+ optional accessible name), mapping
  roles to the native elements that carry them implicitly so `getByRole:heading`
  finds a real `<h2>`, not only `[role="heading"]`.

## Execution flow

`resolve.ts` is called from every other domain folder (`filling/`, `submit/`,
`verify/`, `widgets/`, `safety/`) — nothing above this folder talks to
`by-label.ts`/`by-role.ts` directly.

## What to read first

`resolve.ts`, then `by-label.ts` (the proximity fallback is the part most
worth understanding — it's the reason a page with no accessible markup at
all still resolves reliably).

## What must never be changed casually

- The scoping to `activeRoot()` (`../dom/scope.ts`). Searching the whole
  document instead of the active modal is how a resolver ends up clicking or
  filling a field on the BACKGROUND page behind a form.
- The order of the fallback chain in `resolveChain` — it's tried in the order
  the recipe lists it, accessibility-first. Changing the order changes which
  element a drifted recipe lands on.
