# safety/ — never do the wrong thing to the wrong element

## What problem this solves

Automation that mis-clicks once can cascade: a stray dropdown left open
occludes the form and makes every following field register as "not found";
a mis-picked "+ Create …" row opens a whole second dialog. This folder exists
so those failure modes are recovered from safely, without ever touching the
one dialog the run is actually supposed to be filling.

## Important files

- `dialog-guard.ts` — `dismissOverlays` (close a stray open dropdown/popover
  by clicking a neutral point strictly INSIDE the active modal — never
  Escape, which would close the modal itself), `dialogCount` (baseline count,
  so a step that opens a NEW dialog is detectable), and `closeStrayDialog`
  (close a stray creation dialog via its Cancel/Close button — but ONLY a
  dialog that does not contain the protected form's own ready element).

## Execution flow

The orchestrator (`background.ts` / the learn orchestrator) calls
`dialogCount` before a probe/step and again after; if the count rose,
`closeStrayDialog(protectSelector)` is called with the FORM's `readySelector`
as the thing to protect. `dismissOverlays` is used separately, whenever a
leftover open dropdown needs clearing before the next field is touched.

## What to read first

`closeStrayDialog` — the `protectSelector` parameter and the filter that
builds `stray` from `dialogs` is the entire safety mechanism in one place.

## What must never be changed casually

- `closeStrayDialog` must never close a dialog that contains (or is) the
  protected form element. This is a hard invariant, not a heuristic — get it
  wrong and the run closes the very form it's supposed to be filling.
- `dismissOverlays` must never dispatch Escape. It only ever clicks a point
  inside the active dialog's own bounds.
