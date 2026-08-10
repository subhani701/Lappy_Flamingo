# learn/ — the design-time capture + exploration pipeline

## What problem this solves

Before a form can be filled, it has to be turned into structured data: what
controls exist, what they're called, and (for controls that only appear
after some interaction) how to reach them. That's this folder's job —
`capture.ts` reads the current DOM state; `orchestrator.ts` drives
interactions and re-captures to discover the rest; `structural.ts` does the
deeper structural-state exploration (G3). None of this ever submits or
commits a live recipe — everything here produces a *proposal*, queued for a
human to ratify.

## What capture.ts recognises, and how (as of this pass)

Every category below is either a direct selector match or an evidence-based
cluster — never a blind "any div that looks clickable" guess, which is
exactly the shape of heuristic that has caused real incidents in this
project (a dropdown trigger mis-clustered into a button-group; see the F4c
note below).

| Category | Signal |
|---|---|
| Plain fields (text/select/checkbox/radio/etc.) | Static selector match — see `capture.ts`'s `SELECTOR` |
| Rich-text / contenteditable | `[contenteditable="true"]` |
| ARIA-pressed-only toggle buttons | `[aria-pressed]`, no `role=checkbox`/`switch` needed |
| Range / color / month / week / time inputs | Already-captured plain `<input>`s; only classification needed |
| Segmented button-groups / tiles | Clustering: ≥3 short-named option buttons/tiles sharing a container |
| OTP / split-code groups | Clustering: ≥3 adjacent `maxlength="1"` (or `autocomplete="one-time-code"`) boxes |
| **Repeat groups (line-item tables)** | **Clustering: `<tr>` / `[role="row"]` / `data-row-*` rows sharing a common parent — see below** |
| **Tag/chip multi-select (no native `.multiple`)** | **A text input beside a `role="listbox"` tray whose class names it a tokenizer (`RawControl.tokenTrayContainer`) — see below** |
| Canvas (signature/drawing) | `canvas` tag — captured, always labeled `unsupported` |
| Drag-and-drop-only file dropzones | Visible wording ("Drag and drop files here"), no real `<input type=file>` inside |
| **No-ARIA custom dropdown triggers** | **Not a selector at all** — see below |

Everything above reaches into open shadow roots and same-origin iframes too
(`runtime/dom/deep-query.ts`) — a control encapsulated inside a web
component's shadow DOM is no longer invisible to any of this.

**Security invariant:** the standard-fields sweep never reads/emits `.value`
for a `type="password"` input, even when the field is prefilled (autofill, a
saved login) — a captured control's value is persisted to disk and reviewed
by a human; a credential must never end up in that file. Enforced at capture
time (`capture.ts`) AND backstopped at save time
(`backend/src/services/proposal-store.ts`'s `assertNoLeakedSecrets`, which
refuses to write a proposal carrying one).

## Repeat groups — SAP-style line-item tables

`detectRepeatGroups()` (called once by the orchestrator, after capture/
exploration settles) recognises a repeated-row structure — an SAP-style line-
item table is the canonical case — and builds a `RepeatGroup` (recipe.ts):
one row-relative locator template, re-resolved live per row at fill time,
instead of a flat `getByLabelNth:<label>|<k>` per field (the wrong-row-
corruption bug the RepeatGroup shape exists to prevent).

Anchored on the same "cluster candidates sharing an enclosing container"
shape as button-groups/tile-groups/OTP-groups above, one level up: the
candidates are ROW CONTAINERS (`<tr>`, `[role="row"]`, `data-row-*`), not
leaf controls. **Every element inside a detected row is added to `claimed`
BEFORE the button-group/tile-group clustering passes run** (not after) — a
table whose rows happen to look like 2-8 short-text, pointer-cursor cells is
exactly the shape those passes cluster into a fake segmented option-group
(the TIP SAP-systems status-table incident), so ordering here is load-
bearing, not cosmetic.

## Tag/chip multi-select — no native `.multiple` to check

A native `<select multiple>` is a real, checkable DOM signal
(`element.multiple`). A tag/chip-input widget (SAPUI5's `sap.m.MultiComboBox`/
`MultiInput`, react-select multi, MUI Autocomplete `multiple`) has no such
property — it's a text input with a persistent chip tray beside it. Detected
via `tokenTrayOf()`: a `role="listbox"` container within a few ancestor hops
of the input, whose OWN class names it as a tokenizer (`/token/i`) — the
class check matters because `role="listbox"` is ALSO what an ordinary single-
select combobox's open OPTIONS POPUP carries; without it, any combobox open
at capture time would false-positive as multi-select.

Sourced from OpenUI5's own `TokenizerRenderer.js` (the `sapMTokenizer` class)
— official framework documentation, not a live-verified guess; flagged for
confirmation once a real SAPUI5/Fiori target is available (see
`docs/design/sapcapture.md`'s reconnaissance-first discipline).

## F4c — evidence-based combobox-trigger discovery

A plain, no-ARIA `<div>`/`<span>` acting as a dropdown trigger has no
selector that safely identifies it up front — anything broad enough to catch
it ("any div with `cursor:pointer`") would also catch things that aren't
dropdowns. Instead, `orchestrator.ts`'s `walk()` — which already safely
clicks every non-destructive candidate button and reverts it, looking for
newly-revealed form fields — now ALSO checks whether the click opened a real
dropdown/suggestion panel (`bridge.optionPanelOpen()`, a pure observation).
Only THEN is the clicked element registered as a combobox control
(`registerDiscoveredCombobox`), and it immediately goes through the same F6
widget-contract probing every other combobox does. No new guessing — this
reuses the exploration engine's existing safety machinery end to end.

## What to read first

`capture.ts`'s `captureRawControls()` top to bottom — every clustering pass
follows the same shape (candidate sweep → container-of walk → threshold
check → push one composite `RawControl`). Then `orchestrator.ts`'s `walk()`
for how exploration drives and reverts triggers safely.

## What must never be changed casually

- Every clustering pass's minimum-size threshold (`>= 3` for OTP,
  button-groups; `>= 2` for tile-groups). Lowering it turns an ordinary pair
  of unrelated controls into a false composite.
- F4c's evidence requirement. Do not replace `bridge.optionPanelOpen()`'s
  click-and-observe check with a static selector — that reintroduces exactly
  the class of bug this mechanism was built to avoid.
- The `claimed` set discipline in `capture.ts` — every element absorbed into
  a composite control must be added to `claimed` so it's never ALSO captured
  as its own separate field (a double-bind of one column onto two steps).
  Repeat-group row claiming runs FIRST, before button-group/tile-group
  clustering — moving it later reopens the fake-tile-group-over-a-data-table
  bug (see "Repeat groups" above).
- `tokenTrayOf()`'s combined `role="listbox"` + token-class-name check. Either
  signal alone is unsafe: role alone false-positives on an open single-select
  dropdown; a class-name guess alone would be a blind, unverified heuristic.
