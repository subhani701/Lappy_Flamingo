# safety/

**Problem this solves:** every guard here exists because automation touched
the wrong thing at least once during this project's development, on a real
portal, with real (if test) data. None of this is speculative hardening.

## Key files

- **`control-point.ts`** — `controlPoint` computes a click point and then
  re-confirms, via `elementFromPoint`, that the point actually lands on the
  intended control before handing back coordinates. Also `rectOf` (viewport
  rect for the trusted transport) and `focusControl` (the submit Enter-fallback).
- **`dialog-guard.ts`** — `markBaselineDialogs`/`dismissStrayDialogs`. A
  mis-clicked control (a "+ Create X" affordance, a picker) can open a modal
  OVER the form; this closes anything that wasn't open when filling started,
  while never touching the form itself if the form IS a modal.
- **`focus-guard.ts`** — `focusedInScope`, so a keystroke can't land in the
  background page behind a modal.

## What must never be changed casually

- **`controlPoint`'s `elementFromPoint` check is not optional hardening** —
  removing it lets a stale or covered rect click whatever is actually there,
  which for a Submit-adjacent control means clicking Submit itself.
- **`dismissStrayDialogs` must never close a baselined dialog.** The baseline
  check (`data-rpa-baseline`) is what lets a modal-shaped FORM coexist with
  this guard at all — get the check backwards and the guard closes the form
  it's supposed to be filling.
- Call `markBaselineDialogs()` **before** the fill starts, not after — it can
  only tell "pre-existing" from "stray" by what was open at that moment.
