# filling/

**Problem this solves:** write a recipe's values into whichever NATIVE
controls this runtime can handle on its own (text inputs, `<select>`,
checkboxes), and decide — per step — whether to do that now or defer to the
trusted/synthetic widget-strategy layer above it.

## Key files

- **`fill-form.ts`** — the orchestrator. Read this first: it's the per-step
  loop, and it's where the halt-vs-continue decision is made (a REQUIRED step
  that misses its locator/value/apply halts the run outside dry-run; a
  dry-run always keeps going so a developer sees every field in one pass).
  It never calls submit.
- **`apply-fill.ts` / `apply-select.ts` / `apply-check.ts`** — one file per
  action, each answering "how do we write THIS kind of value into a resolved
  element". `apply-fill.ts` is unreachable from `fill-form.ts` today (fill
  steps are always deferred to the trusted layer on this portal) but is kept
  for completeness and because a widget strategy could call it directly.
- **`clear-control.ts`** — clears a text control before trusted typing begins,
  so a re-run's leftover text can't get appended to a fresh search.

## What must never be changed casually

- **`fillForm` must never call `submitRecipe`.** Filling and submitting are
  separate calls made by the caller (`background.ts` / `dry-run.ts`) precisely
  so a half-filled form can't be submitted — don't "simplify" this by having
  one call the other.
- **`applyCheck`'s idempotency** — set the checkbox property, or click ONLY
  when the current state doesn't match. Toggling unconditionally would flip an
  already-correct checkbox back off on a re-run.
