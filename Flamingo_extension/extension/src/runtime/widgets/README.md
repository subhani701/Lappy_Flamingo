# widgets/ — anything more than "set a value"

## What problem this solves

Plain inputs, native `<select>`s, and checkboxes are handled directly in
`filling/apply-step.ts`. Everything else — a server-backed autocomplete
rendering its options in a portaled panel, a segmented button-group/tile
selector with no native listbox, a design-time-only "just pick something the
form offers" helper — needs its own find/match/commit logic. That logic lives
here, one widget family per subfolder.

## Important files

- `dropdown/option-panels.ts` — finds the currently-open dropdown/suggestion
  panel(s), by known class heuristics first, then by SHAPE (`floatingOptionPanels`)
  when the markup doesn't match any of them. Also the create/placeholder-row
  predicates (`isCreatableRow`, `isPlaceholderRow`) shared by every dropdown lookup.
- `dropdown/find-option.ts` — finds ONE visible option row matching a value
  inside those panels; `optionRect` is its coordinate-transport counterpart.
- `dropdown/commit-option.ts` — `clickOption` (click a matched option by
  element, never by coordinate — race-free) and `pickFirstOption` (design-time
  only: pick a REAL option the dropdown offers instead of failing on a
  fabricated value).
- `segmented/` — Incoterms/Mode-of-Shipment-style button-groups: find the
  group's visible label (`group-scope.ts`), the option tiles that belong to
  it (also `group-scope.ts`'s `scGroupScope`, scoped so one group can never
  read another group's state), and text-match/active-state predicates
  (`option-match.ts`). `select-option-point.ts` ties them together into the
  guarded click point and the active-option read-back — plus
  `selectAnyOptionPoint`, the design-time-only fallback that picks a REAL
  option this group offers when the intended value matches none (mirrors
  `pickFirstOption` above; only ever called when `io.pickAnyOnMiss` is set,
  never for a real operator fill).
- `native-select.ts`, `native-multi-select.ts`, `clear-control.ts`,
  `read-control.ts` — small, single-purpose helpers used by both the direct
  filler and the trusted-input strategies in `shared/widget-strategies.ts`.
  `native-multi-select.ts` sets each `<option>.selected` directly rather than
  through the native-setter trick — React's controlled multi-select
  re-derives `.selected` per option from its `value` array prop on every
  render; it doesn't instrument the property the way it does `input.value`,
  so there's nothing to bypass.
- `otp-group.ts` — a verification-code / split-digit group (N single-
  character boxes, one logical value). Resolves the GROUP by its label (the
  same `scLabelEl`/`scLabelText` lookup `segmented/` uses — an OTP group has
  no single control either), then finds the sibling boxes and distributes one
  character per box via the ordinary native-setter primitives (these ARE
  plain `<input>`s, so no new write mechanics are needed here, unlike
  contenteditable's).

## Execution flow

A widget lookup always starts from a resolved GROUP or CONTROL point (from
`../locator/` or the group-scope helpers here), then narrows to the specific
option within that scope, then commits via either a direct element click
(`commit-option.ts`) or a guarded coordinate handed back to the trusted-input
transport (`select-option-point.ts`, `dom/actionability.ts`'s `controlPoint`).

## What to read first

`dropdown/find-option.ts` — it has the clearest example of the "small overlay,
never the page shell" safety guard that recurs across this whole folder.

## What must never be changed casually

- The "never a near-full-viewport container" size guard in `option-panels.ts`
  and `find-option.ts`. Removing it is how a dropdown search ends up
  searching the entire page and clicking something in the background list
  behind the modal — a proven incident, not a hypothetical.
- The create/placeholder-row exclusion in `find-option.ts`/`commit-option.ts`.
  Auto-picking a "+ Add New …" row opens a second form and derails the fill.
- The group-scoping in `segmented/group-scope.ts`. Without it, one button-group's
  selection can read or click a different group's tile.
