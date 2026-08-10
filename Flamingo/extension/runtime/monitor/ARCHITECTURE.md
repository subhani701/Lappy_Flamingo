# The monitor — run-time filler architecture

## 1. What this does

This is the code that actually touches a real freight-portal form: it reads a
**recipe** (a JSON description of a form — see `shared/recipe/recipe.ts`) and a
**record** (one row of CSV data), resolves each step's locator against the live
page, writes the value in, reads back what actually stuck, and — only when
explicitly told to — clicks Submit.

It is **pure DOM**: no `chrome.*` API, no Playwright, no network calls, no
knowledge of *which* portal it's running against. That's what lets the exact
same code run in two places (design doc §9, "two delivery vehicles share the
three-plane logic"):

- **The extension's content script** (`extension/content/content.ts`) calls it
  directly against the operator's real, logged-in tab.
- **The CDP dry-run runner** (`runner/src/dry-run/dry-run.ts`) injects the
  standalone build (`../monitor.global.ts`, which puts this module's exports on
  `window.__voltusMonitor`) into a Playwright-controlled tab, so a dry-run
  measures the exact same logic that will run in production — not a look-alike.

There is exactly one way in: **`index.ts`**. Nothing outside this folder should
ever import from a file inside it directly — that's what keeps the public
contract (the function names `content.ts`/`background.ts`/the CDP runner
depend on) enforceable rather than accidental.

## 2. Main execution flow

```
Recipe + Record
      │
      ▼
 fillForm()                    filling/fill-form.ts
   │  • readySelector gate: is the form actually on the page?
   │  • per step: resolve locator → apply (or defer) → record result
   │  • NEVER clicks submit
      │
      ├─▶ locator/resolve.ts ──▶ locator/by-label.ts, locator/by-role.ts
      │        (CSS / getByLabel / getByRole, with a fallback chain)
      │
      ├─▶ filling/apply-fill.ts / apply-select.ts / apply-check.ts
      │        (native controls: text input, <select>, checkboxes)
      │
      └─▶ steps needing REAL keystrokes (combobox/fill/upload) are DEFERRED
               here and driven afterward by shared/runtime/widget-strategies.ts
               over trusted (CDP) or synthetic input — see §7 below.
      │
      ▼
 probing/read-back.ts          did the fill actually PERSIST after the
                                framework settled? (a custom widget can accept
                                a value and then clear itself on re-render)
      │
      ▼
 submit/submit-point.ts        Playwright-style actionability poll: attached,
                                visible, stable across two frames, enabled,
                                receives-events
      │
      ▼
 submit/submit-recipe.ts       the ONE click — resolve + click, never retried
      │
      ▼
 verification/check-success.ts  did the portal confirm, fail, or is it unknown?
```

## 3. Folder responsibilities

| Folder | Answers |
|---|---|
| `locator/` | "How do we find the element a recipe locator names?" |
| `filling/` | "How do we write a value into a NATIVE control, and orchestrate a whole recipe's fields?" |
| `probing/` | "How do we report what's on the page, without changing anything?" |
| `submit/` | "How do we safely perform the one binding action?" |
| `verification/` | "Did the portal actually accept the submission?" |
| `widgets/` | "How do we find/click the right option in a custom widget (dropdown, button-tile group)?" |
| `safety/` | "What stops automation from touching the wrong thing?" |
| `input/` | "How do we fire a believable keystroke/click from page JS?" |
| `dom/` | Low-level, recipe-agnostic element primitives shared by everything above. |

Each has its own `README.md` where the folder's invariants aren't obvious from
the file names alone.

## 4. How a recipe becomes actions

Each `Step` (see `shared/recipe/recipe.ts`) names an `action`
(`fill | select | check | click | combobox | select-by-click | upload |
repeat-group`) and a `locator` (a primary string plus fallbacks). `fillForm`
walks the recipe's steps in order:

- `combobox` / `fill` / `upload` need REAL keystrokes to work on this React
  portal (a synthetic `.value` write is ignored or reverted) — `fillForm`
  defers them, marking the step `note: 'deferred to trusted (CDP) layer'`.
  The caller (`background.ts` for the operator, `dry-run.ts` for the runner)
  drives those afterward via `shared/runtime/widget-strategies.ts`.
- `click` presses a control that writes no value (an "Add row" button) via a
  synthetic pointer sequence.
- `select` / `check` are applied directly to the resolved native control
  (`filling/apply-select.ts` / `apply-check.ts`).
- `repeat-group` fans out into one `StepResult` per row/option field
  (`filling/fill-repeat-group.ts`) — see §4a below. Anything else falls
  through to "value rejected".

## 4a. Repeat groups (line-item tables)

A `repeat-group` step's `repeat` plan (`shared/recipe/recipe.ts`) names an
`addOption`/`addRow` trigger, an `optionContainer`/`rowContainer` selector, and
per-field mini-steps. `fill-repeat-group.ts` turns the bound collection into an
ordered op sequence (`shared/recipe/repeat.ts`'s `expandRepeatGroup`, addressed
by 0-based POSITION — "the Nth rendered row") and executes it by **re-resolving
that position against the live DOM on every single operation** via
`locator/resolve.ts`'s `resolveAll` — never a locator or index frozen at the
start of the run. This is what makes it safe against a row being
added/removed mid-run: "row 3" is re-queried every time, never remembered.

`getByLabel`/`getByRole` resolution (`by-label.ts`/`by-role.ts`) accepts an
optional root, defaulting to the active dialog — a row/option field passes its
own row container instead, so "Qty" resolves to THIS row's Qty.

Only row/option fields whose action is native (`select` | `check` | `click`)
are actually driven today. `fill` / `combobox` / `upload` inside a repeat group
need row-scoped TRUSTED input, which `shared/runtime/widget-strategies.ts`'s
`DomBridge` does not yet support (no per-row scope parameter) — those fields
fail loud with an explicit note rather than risk an unscoped fill landing in
the wrong row.

A **required** step that can't be located, has no data, or rejects the value
**halts the whole run** outside dry-run — see §11.

## 5. How locator resolution works

A locator is `strategy:value` or, with no recognized prefix, a plain CSS
selector (`locator/resolve.ts`). Two strategies exist because this portal
provides neither reliable ARIA nor form-control associations:

- `getByLabel:X` (`locator/by-label.ts`) — proper `for`/`id` first, then
  proximity (nearest control under the matched `<label>`), then a
  word-bounded **tail match** for labels the aria snapshot merged with a
  neighbour's trailing words, then `aria-label` on the control itself.
- `getByRole:role[name="X"]` (`locator/by-role.ts`) — maps ARIA roles to the
  native elements that carry them implicitly.

Every resolution (`by-label`/`by-role`, and therefore everything built on
`resolveOne`) is scoped to the innermost open `[role="dialog"]`
(`dom/active-root.ts`) — this form IS a modal over a background list page, and
an unscoped query has previously resolved (and clicked) the background page's
own field.

## 6. How widgets are handled

Two widget families need more than "resolve and set a value":

- **Dropdowns/autocompletes** (`widgets/dropdown/`) — options are found by
  `findVisibleOption` (`option-containers.ts`), scoped to a small set of known
  overlay containers (never the whole page — see §11), preferring a
  learned F6 widget contract when one exists. `click-option.ts` clicks the
  resolved option by ELEMENT, not by coordinate, so a scrolling list can't
  cause a mis-click.
- **Segmented button-groups / option tiles** (`widgets/select-by-click/`) —
  Incoterms, Mode of Shipment, etc. The recipe locator points at the GROUP's
  own label (there's no single control); `group-scope.ts` finds that label and
  the option container nearest it, `matching.ts` does token-prefix text
  matching ("FCA" ↔ "FCA - Free Carrier" but never "Sea" ↔ "SEALEAD"), and
  `select-option.ts` exposes the guarded click point / active-option readback.

## 7. Why trusted/CDP input exists

A content script can **never** produce `isTrusted: true` events — a browser
guarantee, not a gap to engineer around. This portal's server-backed
comboboxes only run their search on trusted keystrokes, so a synthetic
`.value` write does nothing for them (proven by
`runner/src/mock/mock-cdp-check.ts`). Two transports exist as a result:

- **Trusted (CDP)** — used by the dry-run runner, which controls the browser
  over the DevTools protocol and can dispatch real `Input.*` commands.
- **Synthetic (`dom`/`native` tier)** — this module's `input/` folder: full
  pointer+mouse twin sequences, `keydown`→`beforeinput`→native-setter→`input`
  keystrokes, everything a real widget actually branches on. This is the
  operator extension's ONLY transport — by design (doc §9.1), so the shipped
  extension needs no `debugger` permission and shows no "being debugged" banner.

Which tier a given step needs is decided **once, at learn time**, recorded as
the step's `inputTier`, and replayed unchanged in production — never escalated
at run time, because then production would silently differ from the dry-run
that approved it.

## 8. How dry-run differs from production execution

They are the SAME code (`window.__voltusMonitor`, injected either by the
extension's manifest or by the CDP runner's `page.evaluate`). The only
difference is which caller drives it and which input transport is available:
the operator extension always uses the synthetic tier; the dry-run runner can
additionally use the trusted CDP tier for steps that declare `inputTier: 'cdp'`.
A dry-run **never calls `submitRecipe`** — it fills, then reads back, then
stops, so a developer can eyeball the result before anything is ratified.

## 9. How verification works

Three layers, in order of "how much do we trust this":

1. **Read-back** (`probing/read-back.ts`, `probing/read-control.ts`) — did the
   value actually persist after the framework settled? A DOM write that a
   custom widget silently reverted is worse than useless to report as success.
2. **`verify` contract per step** (`shared/runtime/widget-strategies.ts`'s
   `verifyMatch`) — compares the read-back against the record's value using
   the step's declared match mode (`exact`/`prefix`/`contains`) and
   normalization (e.g. `digits` for masked phone fields).
3. **Success check** (`verification/check-success.ts`) — after submit, the
   four-condition check from design doc §5.2 (confirmation present, matches
   the portal's regex, required wording present, no error markers), delegated
   to the shared, pure `evaluateSuccess` so this and the offline tests agree
   exactly. If the configured region isn't even on the page, the outcome is
   `unknown` — verify manually — never silently `ok`.

## 10. Why submit is isolated

`fillForm` **never** submits — filling and submitting are different files
(`filling/fill-form.ts` vs `submit/submit-recipe.ts`) called at different
times by the caller, only after every field (including the deferred ones) is
filled and verified. A submitted, binding freight record can't be un-sent —
the only "undo" is the portal's own cancel process — so the code structure
itself makes "submit a half-filled form" require an extra, explicit call that
isn't in this file at all.

`submit/submit-point.ts` additionally reimplements Playwright's exact
actionability checks (attached → visible → stable across two animation frames
→ enabled → receives-events) so the button is only ever clicked once it is
truly ready — never mid-animation, never while disabled.

## 11. Safety invariants

These are structural, not incidental — removing any of them re-opens a
previously real incident:

- **`readySelector` gate** — `fillForm` refuses to touch a page that hasn't
  finished loading the target form.
- **Modal scoping** (`dom/active-root.ts`) — every lookup is confined to the
  innermost open dialog. Fixed a run that loaded the wrong existing record by
  resolving a field on the background list page.
- **Option-container scoping** (`widgets/dropdown/option-containers.ts`) —
  dropdown option matches are confined to a small set of known overlay
  containers, filtered to reject near-full-viewport "containers". Fixed a run
  that clicked a Suspects-list cell reading "Corporate Offices".
- **Create-row rejection** (`CREATE_ROW` in `option-containers.ts`) — a fill
  must only ever pick an EXISTING option, never a "+ Create X" / "Add new …"
  affordance, which would open an unwanted create-entity modal.
- **`controlPoint`** (`safety/control-point.ts`) — a coordinate click is only
  ever fired once `elementFromPoint` re-confirms the point lands on the
  intended control. This is what makes "a stale rect can't click Submit"
  structural rather than hopeful.
- **One-shot submit** (`submit/submit-recipe.ts`) — never retried, never
  called from inside the fill loop.
- **Checkbox idempotency** (`filling/apply-check.ts`) — set the property
  (native) or click-only-if-wrong (ARIA), so a re-run can't flip a
  correctly-set checkbox back off.
- **`focusedInScope`** (`safety/focus-guard.ts`) — trusted/synthetic keystrokes
  are only sent when focus is confirmed inside the active dialog, so typing
  can't leak into the background page.

## 12. Dependency direction

```
index.ts
  │
  ▼
filling/ · probing/ · submit/ · verification/ · widgets/     (domain operations)
  │
  ▼
locator/ · safety/                                            (find things / stay safe)
  │
  ▼
dom/ · input/                                                  (raw DOM + event primitives)
```

`dom/` and `input/` never import anything above them, and nothing outside this
folder imports anything BELOW `index.ts` — the only files `content.ts`,
`background.ts`, `popup.ts`, and `../monitor.global.ts` may import from are
`index.ts`. `types.ts` and `verification/check-success.ts` are the only files
here that reach outside the folder, and only into `shared/recipe/recipe.ts`
and `shared/runtime/success-check.ts` respectively — this module has no
knowledge of the recipe COMPILER, the backend, chrome.* messaging, or CDP.
