# The runtime — how a recipe becomes DOM actions

This folder is the run-time filler and verifier described in the design doc's
§5/§9.1: pure DOM code, no `chrome.*`, no Playwright, no knowledge of any
specific portal. It follows a recipe. Two very different callers execute it
against a real page and must see identical behavior:

- **The extension**, via `content.ts`, which imports these functions directly
  and adds Chrome messaging around them.
- **The CDP runner** (`runner/`, a separate package), which injects
  `monitor.global.ts` into the page and calls the same functions through
  `window.__voltusMonitor` via Playwright's `page.evaluate`.

That second consumer is why `monitor.ts` exists as a thin barrel and why its
exported names must never be renamed casually — there is no compiler link
across the two packages checking that contract; only careful discipline does.

## Execution flow

```
Recipe (shared/recipe.ts)
  │
  ▼
runtime API  ──────────────────────────────────────────────
  │  fillForm()            — fills click/select/check steps in-page
  │  (widget-strategies.ts, one level up in shared/, drives fill/combobox/
  │   select-by-click steps with TRUSTED input — see "Why fill/combobox steps
  │   are deferred" below)
  ▼
step execution  (filling/fill-form.ts)
  │  for each step: resolve its locator → apply its action → record the result
  ▼
locator resolution  (locator/)
  │  resolve.ts dispatches getByLabel: / getByLabelNth: / getByRole: / bare CSS
  │  to by-label.ts / by-role.ts, scoped to the open modal (dom/scope.ts)
  ▼
widget / input strategy  (widgets/, input/, dom/native-value.ts)
  │  click/select/check apply directly; dropdowns and segmented button-groups
  │  have their own find/match/commit logic; typing and clicking that must
  │  simulate a real user go through input/'s synthetic event primitives
  ▼
DOM interaction
  │  the actual element mutation / event dispatch
  ▼
read-back verification  (filling/read-back.ts, widgets/read-control.ts)
  │  what does the control ACTUALLY hold now — a set that didn't persist is a
  │  miss, not a success
  ▼
submit  (submit/submit-recipe.ts)
  │  one click, only after every field is filled and verified — see "Why
  │  submit is isolated" below
  ▼
success verification  (verify/check-success.ts + shared/success-check.ts)
     did the portal actually confirm — never assumed from "no exception"
```

## Folder responsibilities

| Folder | Answers |
|---|---|
| `locator/` | How do we turn one recipe locator string into a DOM element? |
| `dom/` | Low-level primitives every other folder leans on: which root to search (`scope.ts`), reaching into shadow DOM and same-origin iframes (`deep-query.ts`), how to write a value so a framework notices (`native-value.ts`), a contenteditable's genuinely different write mechanism (`contenteditable.ts`), rects (`rect.ts`), and Playwright-style actionability (`actionability.ts`). |
| `filling/` | How does a whole recipe get filled, one step at a time, and how do we know what actually landed? |
| `submit/` | The one binding click — kept apart from everything above on purpose. |
| `verify/` | Did the submit actually succeed? |
| `widgets/` | Anything more than "set a value" — dropdowns, segmented button-groups/tiles, multi-value selects, OTP/split-code groups, native `<select>` exploration, clearing before typing, reading a control's committed state. |
| `safety/` | Guards against automation doing the wrong thing to the wrong element — never closing the form we're filling, never leaving a stray dropdown open to eat the rest of the run. |
| `input/` | The lowest layer: synthetic pointer/keyboard event sequences a content script can legally produce. |
| `types.ts` | The result/contract types every other folder and every external consumer shares. |

## Why fill/combobox/select-by-click/select-many steps are deferred

`fillForm` (`filling/fill-form.ts`) only applies `click`, `select`, and
`check` steps itself. Text fields (`fill`) and server-backed autocompletes
(`combobox`) need **trusted** input — on React portals, a synthetic
`.value` set is either reverted on the next render or ignored outright by an
autocomplete. Only real keystrokes commit. `select-many` (multi-value
controls) needs the same widget-interaction treatment, not a direct
value-set. So those steps are recorded as `"deferred to trusted (CDP)
layer"` here, and driven separately by `shared/widget-strategies.ts`
(transport-agnostic strategies) called from `background.ts`, which talks to
this runtime's DOM primitives (`controlPoint`, `clearControl`, `readControl`,
`optionRect`, `clickOption`, `setMultiSelect`, `fillOtpGroup`, …) through
`messaging/dom-bridge.ts`. `select-by-click` steps are filtered out at that
same background.ts layer before `fillForm` ever sees them driven end-to-end
that way — this runtime's own segmented-selection code (`widgets/segmented/`)
provides the DOM primitives that strategy calls into, not a second,
competing driver. `otp-split` is the one exception worth calling out: it's
still action `'fill'` (already deferred above), but its own strategy
(`shared/widget-strategies.ts`'s `runOtpStrategy`) is a single direct
DOM write across the group's N boxes — there's no widget to open/type/click,
so no trusted-input tier is actually needed, only the deferral (`fillForm`
never resolves a GROUP locator itself — the group's sc*-style label lookup,
`widgets/otp-group.ts`, is a different resolution path entirely).

## Why trusted/CDP input exists, and how dry-run differs from production

A content script can never produce `isTrusted: true` events — that's a
browser guarantee, not a gap to engineer around. `input/` is the most
faithful thing a content script CAN do: complete, correctly-shaped event
sequences at the right coordinates, carrying the properties real widgets
inspect. Whether a given widget accepts synthetic input or needs the CDP
transport is a property of that widget, decided once at learn time (recorded
on the step as `inputTier`) and replayed unchanged in production — never
escalated at run time, because then production would silently differ from
the dry-run that approved it.

Dry-run and production run the exact same functions in this folder. The only
differences are at the caller level: a dry-run never calls `submitRecipe`
with intent to keep the result, sets `dryRun: true` so `fillForm` reports
every miss instead of halting on the first one, and (in `widgets/dropdown/`)
may fall back to `pickFirstOption` — picking a real option the dropdown
offers instead of failing on a fabricated value — which is never used in a
real operator fill.

## How shadow DOM and same-origin iframes are reached

Every selector-based lookup in this folder — capture, locator resolution,
dropdown-option search, dialog detection — runs through
`dom/deep-query.ts`'s `deepQuerySelector`/`deepQuerySelectorAll` instead of
the plain DOM methods. It's a pure breadth change: `getByLabel:X` and bare
CSS selectors mean exactly what they meant before, just tried against every
open shadow root and reachable same-origin iframe document nested under the
search root, not only the light DOM. No recipe needs to change.

Two things stay permanently out of reach, by browser design, not a gap in
this code: a **closed** shadow root (`element.shadowRoot` is `null` from the
outside — that opacity is the entire point of closed mode) and a
**cross-origin** iframe (`iframe.contentDocument` is `null` — the same-origin
policy). `deep-query.ts` skips both silently rather than erroring.

## How a contenteditable rich-text field is filled

A contenteditable div (Slate/Quill/Draft.js/TipTap/Lexical, or a hand-built
editor) has no `.value` property at all, so `dom/native-value.ts`'s
native-setter trick — the mechanism every OTHER text-like control in this
codebase relies on — has nothing to bypass here. `dom/contenteditable.ts` is
the one genuinely different write mechanism in the runtime:
`document.execCommand('insertText', …)` as the primary path (still
implemented by every current browser despite the deprecation notice, and it
runs through the browser's real editing-command pipeline, so real editors
observe it correctly), with a manual `Selection`/`Range` insertion as a
fallback. `input/synthetic-type.ts` and `widgets/clear-control.ts` both
branch to it via `isContentEditable()`. Read-back needed no changes at all —
`filling/read-back.ts` already fell back to `el.textContent` whenever
`.value` was undefined.

## How verification works

Three layers, each answering a different question:

1. `filling/read-back.ts` / `widgets/read-control.ts` — what does this ONE
   control hold right now (used mid-fill and by dry-run).
2. `filling/probe-recipe.ts` — resolve EVERY locator read-only, including
   `submit` — so a dry-run can catch "submit points at the logo" before
   anything is ever clicked for real.
3. `verify/check-success.ts` — after a real submit, did the portal actually
   confirm. Delegates the four-condition check to `shared/success-check.ts`,
   a pure function unit-tested independently of any DOM, so the extension and
   offline tests agree exactly on what "confirmed" means.

## Why submit is isolated

`submitRecipe` (`submit/submit-recipe.ts`) is never called from inside
`fillForm`. It is a deliberate, separate call the orchestrator (`background.ts`)
makes only after every field — including the CDP/trusted-driven ones — is
filled and verified. This is the structural guarantee that a half-filled form
is never sent: there is no code path from "start filling" to "submitted"
that doesn't pass through an explicit, external decision point. If the submit
locator can't be resolved, it halts — never guessed at, never healed.

## Safety invariants (do not relax these casually)

- **`fillForm` never submits.** Submission is always a separate, explicit call.
- **A broken submit locator halts.** It is never auto-healed, never falls
  back to "click something that looks like Save."
- **`closeStrayDialog` (`safety/dialog-guard.ts`) never closes the form it's
  protecting.** `protectSelector` identifies the form; only a DIFFERENT,
  newer dialog is ever closed.
- **`dismissOverlays` never presses Escape.** Escape would close the modal
  form itself, not just the stray dropdown. It only clicks a neutral point
  strictly inside the active dialog.
- **Dropdown/option search never scans the whole document** (`widgets/dropdown/`,
  `dom/scope.ts`'s `activeRoot`). A modal form's fields must never resolve
  into the background page behind it — this has caused real incidents
  (a background list row getting clicked and loading the wrong record).
- **A create/add-new row (`+ Add New …`) is never auto-picked** unless the
  wanted value literally IS that row's text. Auto-picking one opens a second
  form and derails the fill.
- **A no-ARIA custom dropdown trigger is never guessed from markup alone.**
  `learn/orchestrator.ts`'s discovery of these (F4c) only registers one after
  the exploration engine's already-safe "click and observe" probe proves it
  opened a real option panel (`widgets/dropdown/option-panels.ts`'s
  `hasOpenOptionPanel`) — never from a selector heuristic. This codebase has a
  real incident from guessing here before (a dropdown trigger mis-clustered
  into a button-group).

## What this runtime deliberately does not attempt

A canvas-based signature/drawing field and a drag-and-drop-only file dropzone
are both **captured and honestly labeled unsupported**
(`shared/form-model.ts`'s `'unsupported'` widget class), never silently
skipped and never fabricated a fake fill for. Neither is fixable from inside
a content script: a canvas's state is pixels, not a DOM value, and real
file-selection / OS-level drag events require genuine CDP
(`DOM.setFileInputFiles`) — the exact capability this operator deliberately
gave up when it dropped the `debugger` permission (see "why trusted/CDP
input exists" above). A recipe's coverage report shows these as a specific,
named `pending` reason instead of a vague "unclassified control."

## Dependency direction

```
monitor.ts (public barrel)
   │
   ▼
filling/ · submit/ · verify/ · widgets/ · safety/   (domain operations)
   │
   ▼
locator/ · dom/                                      (DOM primitives + scoping)
   │
   ▼
input/                                               (synthetic event primitives)
```

Lower layers never import from higher ones. `dom/scope.ts` and `input/` know
nothing about recipes, steps, or widgets. `locator/` knows only about
resolving a string to an element. Business vocabulary (`Step`, `Recipe`,
`FillResult`) only appears from `filling/`/`submit/`/`verify`/`types.ts`
upward. This is what lets a change to, say, how dropdown options are found
never risk breaking locator resolution or submit safety.

## What a new developer should read first

1. This file.
2. `types.ts` — the shapes everything else passes around.
3. `filling/fill-form.ts` — the main loop; read it next to `locator/resolve.ts`.
4. `submit/submit-recipe.ts` and `verify/check-success.ts` — short, and show
   the isolation invariant directly.
5. `widgets/README.md` and `safety/README.md` for the two areas with the most
   non-obvious, incident-driven logic.
