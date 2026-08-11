# Session Log — SAP capture hardening + production-readiness pass

Spans **2026-08-09 through 2026-08-11** on the Voltus Flamingo extension
(MV3 Chrome extension + backend + shared + runner), triggered by the CEO's
SAP GUI/Fiori/CALM directive. Organized by phase/date, in the order the
work actually happened. Every item below was implemented, tested, and
verified (`tsc --noEmit` clean + `vitest run` green) across every package it
touched unless marked otherwise.

## Timeline at a glance

- **2026-08-09** — security fix (leaked credentials), table/grid capture
  fix, SAP/Fiori/CALM research pass, SAPUI5-informed capture improvements,
  reconnaissance tooling, `extract.ts` parity rewrite, accordion/disclosure
  fix, cross-origin iframe investigation, two rejected third-party scripts,
  safe field-validation probing (the no-submit alternative).
- **2026-08-10** — live-trace debugging pass: Bug A (add-row falsely
  flagged irreversible), Bug B (depth ceiling too shallow), Bug C (duplicate-
  locator field loss from a compound dedup key — the big one), Bug D (stale
  cross-form AI-prompt leak), Bug E (add-row buttons re-clicked across
  sibling branches).
- **2026-08-11** — Bug F (a UI library's hidden "bubble" checkbox/radio
  input captured as a phantom field).

---

# 2026-08-09

## Phase 0 — Security: credential redaction

**Found:** real SAP credentials (a username + password) captured in plaintext
inside `model.controls[].value` in 8 committed proposal JSON files under
`portals/tip-voltuswave-com/proposals/`. Confirmed the commit containing them
was already pushed to `origin/main` on GitHub.

**Fixed:**
- `extension/src/learn/capture.ts` — never reads/emits `.value` for a
  credential field. Checks BOTH the current `type` attribute AND the WHATWG
  `autocomplete` token (`current-password`/`new-password`) — a "show
  password" toggle flips the former but not the latter, so type-only would
  leave a TOCTOU-shaped gap at the exact moment a user reveals their password.
  Exposed as `isCredentialField()`.
- `runner/src/extract.ts` — same fix ported into the Playwright-side twin
  (found to be using the OLDER, narrower `type==='password'`-only check —
  a real drift between the two capture pipelines).
- `backend/src/services/proposal-store.ts` — added `assertNoLeakedSecrets()`,
  a server-side backstop that refuses to save any proposal carrying a
  password-type control with a non-empty value, independent of the
  capture-time fix.
- Scrubbed the leaked values out of all 8 already-committed files.
- Tests added at every layer (`capture.test.ts`, `proposal-store.test.ts`).

**Not done (needs the user):** rotating the exposed SAP password — a leaked
credential already on GitHub stays compromised regardless of the code fix.

---

## Phase 1 — Table/grid capture correctness

Root incident: a real "SAP Systems" status table on `tip.voltuswave.com` got
mis-captured as 4 colliding fake `button-group` composites (a table row
shaped like 2-8 short-text pointer-cursor cells is exactly what the
tile-group clustering heuristic looks for).

**Fixed:**
- `shared/locator-ladder.ts`'s `disambiguateDuplicateLocators()` was skipping
  every `composite` control — meaning a colliding composite could never be
  disambiguated. (The actual fix ended up being the ordering issue below, not
  this function directly.)
- `extension/src/learn/capture.ts` — reordered so repeat-group row claiming
  runs **before** the button-group/tile-group clustering passes (was running
  after). Added `claimed` guards to both passes so a claimed row/element is
  never reconsidered. This is the actual fix for the TIP incident.
- `shared/widget-strategies.ts`'s `runSelectByClickStrategy` — added a
  design-time-only real-option fallback (`selectAnyOptionPoint`), mirroring
  the fallback `runComboboxStrategy` already had via `pickAnyOnMiss`. Wired
  through `extension/src/runtime/widgets/segmented/select-option-point.ts`
  (new `selectAnyOptionPoint` function), `monitor.ts`, `monitor.global.ts`,
  `content.ts`, `messaging/dom-bridge.ts`, and `runner/src/trusted-input.ts`
  for cross-package parity.
- Regression test in `capture-repeat-groups.test.ts` reconstructing the exact
  TIP incident mechanism (a header row + 2 data rows, garbled proximity
  labels matching what was actually observed) — confirms zero fake composites
  now.

Note: much of the underlying repeat-group detection machinery
(`detectRepeatGroups`, `findRepeatRowClusters`, `shared/coverage.ts`'s
`assembleRepeatGroups`) was built during this same session as work landed
concurrently on this codebase; the ordering bug above was the gap that
survived that work.

---

## Research phase — official SAP documentation

Before writing any more SAP-specific code, ran a deep research pass against
official sources (help.sap.com, the OpenUI5 GitHub source, api.sap.com, SAP
Community) rather than guessing. Findings:

**SAPUI5/Fiori:**
- `sapM*` class-naming convention confirmed from OpenUI5's own renderer
  source. Most `sap.m.*` controls (ComboBox, Select, CheckBox, Switch,
  DatePicker) sit behind a real native `<input>` or standard ARIA role —
  meaning most were **already correctly handled** by existing generic
  capture logic.
- Classic SAPUI5 does **not** use Shadow DOM (only the separate
  `@ui5/webcomponents` project does).
- SAP's own docs confirm UI5 auto-generated ids (`__page0`, `__table0`) are
  explicitly documented as unstable — "can change whenever the control
  structure of the app changes."
- `sap.m.MultiComboBox`/`MultiInput` render a persistent `role="listbox"`
  chip tray (`sapMTokenizer` class) beside a plain `<input>` — no native
  `.multiple` property to detect.
- `sap.ui.table.Table` (the ALV/grid-style table) is virtualized — confirmed
  real, flagged as an honest limitation, not fixed (would need scroll-driven
  recapture, not attempted without a live target).

**Classic SAP GUI for HTML / WebGUI:**
- Frame/frameset usage confirmed to vary by transaction (SAP's own KBAs
  document splitter-control transactions rendering differently) — no
  generic assumption is safe; needs live per-transaction reconnaissance.
- Raw dynpro-style ids (`M0:46:::5:22`) are undocumented and patch-fragile —
  already only used as a low-priority locator fallback, so already safe.
- No officially-supported browser automation path exists for WebGUI (SAP's
  only supported automation is GUI Scripting, for the Windows thick client).

**SAP Cloud ALM:**
- Confirmed data model: Process Scope → Solution Processes/Activities → Test
  Case (description/prerequisites/expected result) → numbered Test Steps.
- Confirmed a real, documented public REST API exists (Test Cases API, Test
  Automation API, Process Hierarchy API on api.sap.com; OAuth2 via XSUAA) —
  a more robust alternative to UI-driving for the CALM test-case-creation ask,
  flagged as a decision point, not yet built.
- Confirmed Cloud ALM's own UI is Fiori-based.
- Confirmed the execution-integration model: Cloud ALM's Landscape Management
  registers an external tool as a Cloud Service + Endpoint, then CALM
  *pushes* to it (not a polling model).

---

## SAPUI5-informed capture improvements

Built from the research above (real framework documentation, not guessing),
each flagged as pending live validation once a genuine Fiori/UI5 target is
available:

- **Token-tray multi-select detection** — `shared/form-model.ts` gained
  `RawControl.tokenTrayContainer`; `capture.ts`'s `tokenTrayOf()` detects a
  `role="listbox"` container within a few ancestor hops whose OWN class names
  it a tokenizer (`/token/i`) — deliberately combined with the class check,
  not `role="listbox"` alone, since that role is also what an ordinary
  single-select's OPEN options popup carries.
- **Unstable auto-id exclusion** — `shared/locator-ladder.ts`'s
  `isUnstableAutoId()` excludes SAPUI5's `__page0`-style ids from ever
  entering a locator fallback chain, in both `capture.ts` and `extract.ts`
  (they share this function directly — it's pure Node-side logic, no
  page.evaluate constraint).
- Confirmed already covered, no new code needed: F4 value-help dialogs (the
  existing F4c evidence-based discovery + F6 widget-contract learning is
  exactly the right tool, since SAP's own docs confirm there's no fixed class
  signature); `sap.m.Table` rows (already matched by the `[role="row"]`
  repeat-group anchor).

---

## Reconnaissance tooling

`runner/src/sap-recon.ts` (new, `npm run sap-recon`) — read-only, automates
`docs/design/sapcapture.md`'s S0 reconnaissance questions against a live
CDP-attached tab: frame/frameset detection (same-origin vs cross-origin, with
control counts), role/label density (thin "table-soup" vs rich markup), and
a flag for any SAPUI5-style unstable ids seen. Answers "does this specific
screen need frame-aware capture" with evidence instead of assumption.

---

## `runner/src/extract.ts` — feature parity + jsdom test harness

Found `extract.ts` (the Playwright-side capture twin, used by the developer
CLI: `capture`/`learn2`/`dry-run`/`ratify`) had drifted roughly 700 lines
behind `capture.ts` — missing repeat-group detection entirely, native
radio-group clustering, OTP-group clustering, token-tray detection, the
expanded field selector (contenteditable/aria-pressed/canvas), and the
`NON_FIELD_INPUT_TYPES` exclusion (a real bug: without it, a submit/reset/
hidden input would get swept in as a fake fillable field).

**Rewrote `extract.ts`:**
- Ported every missing capture category, using extract.ts's existing plain-
  DOM-query convention (no shadow-DOM/iframe piercing here — flagged as a
  known, stated gap, not silently implied fixed).
- Added `extractRepeatGroups()` + wired it into `runner/src/learn2.ts`
  alongside `shared/coverage.ts`'s `assembleRepeatGroups` (which already
  existed with its own test suite).
- **Architectural change for testability:** refactored the three in-page
  routines (`captureRawControlsInPage`, `captureFormMetaInPage`,
  `detectRepeatGroupsInPage`) from anonymous closures buried inside
  `page.evaluate(() => {...})` into named, exported, self-contained top-level
  functions. Playwright serializes a real function reference via
  `.toString()` identically to an inline arrow function — production
  behavior is unchanged — but now the *same* function can be imported and
  called directly in a jsdom test, so tests exercise the actual shipped code,
  not a hand-transcribed copy.
- **New jsdom test harness:** `runner/src/extract.test.ts` (27 tests),
  scoped via a per-file `// @vitest-environment jsdom` docblock rather than a
  repo-wide config change. Added `jsdom` as a runner devDependency. Covers
  credential redaction (including the TOCTOU case), `NON_FIELD_INPUT_TYPES`,
  the expanded selector, token-tray detection, button-group/tile-group/radio-
  group/OTP-group clustering, dropzone hints, the repeat-group-claims-first
  ordering fix, form meta, and all three repeat-group anchors.
- All 27 tests passed on the first run — the strongest available confirmation
  that the port was faithful.

---

## Accordion/disclosure button discovery fix

Found via direct code reading (prompted by reviewing an unrelated, rejected
third-party script — see "Rejected proposals" below): `discoverTriggers()`'s
generic reveal-probe excluded **any** element carrying `aria-expanded` at
all, meaning a standard WAI-ARIA accordion/disclosure button
(`aria-expanded="false"`) was never explored.

**Fixed** narrowly in `extension/src/learn/capture.ts`: allow
`aria-expanded="false"` through unless the element is combobox-shaped
(`role="combobox"` or `aria-autocomplete` present — already handled elsewhere,
re-probing would be redundant/riskier). Deliberately left `[role="tablist"]`-
scoped tabs excluded (`CHROME_ANCESTOR` already blocks them) — that exclusion
exists specifically from a documented past incident ("Home button closed the
form"), and there's no live evidence yet on whether real SAP tab strips are
safe to click. 4 new tests in `capture.test.ts`.

---

## Cross-origin iframe reach — investigated, partially built

A user-proposed idea (`all_frames: true` + a frame-to-frame messaging
bridge) to close what `deep-query.ts` called a "permanent limitation" for
cross-origin iframes. Assessed as technically sound but larger than it first
appears — capture-time discovery is small, run-time frame-aware locator
resolution/dispatch through the whole fill pipeline is not — and narrower in
SAP relevance than it sounds, since classic SAP GUI framesets are virtually
always same-origin (already handled).

**Done (cheap, safe, no-regret):**
- `extension/manifest.json` — added `all_frames: true`. Backward-compatible:
  `chrome.tabs.sendMessage` with no `frameId` targets frame 0 only by
  contract, so every existing message flow is untouched.
- `extension/src/runtime/dom/deep-query.ts` — corrected the doc comment
  (only closed shadow roots are genuinely permanent; cross-origin iframes
  aren't, for an extension specifically, given `all_frames`).
- `runner/src/sap-recon.ts` — now flags cross-origin frames specifically and
  states what closing the gap would take.

**Landed separately during this session** (not authored in this
conversation, but confirmed present and cross-checked): the frame-discovery
half is now actually built — `messaging/frame-registry.ts`, wired through
`content.ts`'s `FRAME_ANNOUNCE` → `background.ts` → `learn-bridge.ts`'s
`crossOriginFrames()`/`extractControlsInFrame()`/`discoverTriggersInFrame()`,
and reported (SEEN, not bound — no frame-aware replay routing exists yet) via
`LearnOutcome.crossOriginFields`.

---

## Rejected proposals (with reasons, for the record)

Two pasted third-party "solution" scripts were reviewed and explicitly
**not** built, each for concrete, specific reasons:

1. **A generic "capture SAP forms" content-script crawler.** No submit/
   destructive-button exclusion at all (this codebase's
   `shared/button-safety.ts` exists specifically because of a documented past
   incident from exactly this gap); captured password values unconditionally
   despite claiming not to; no revert-after-explore; unbounded recursive
   `MutationObserver` re-triggering with no depth cap or debounce; missed
   legacy `<frame>` (only walked `<iframe>`); fragile identity tracking
   (`innerText + className` keying). One genuinely valid idea extracted from
   it: the accordion/disclosure `aria-expanded` gap above.

2. **A "form scenario crawler" that repeatedly, automatically clicks Submit**
   with garbage/boundary/invalid data, dozens of times per form, unattended.
   Rejected outright — this inverts the project's core safety invariant
   (**the learner never submits**; only a human-ratified, deliberate run
   ever does). A real SAP transaction's Save/Create action can have side
   effects far beyond a toy contact form (inventory reservation, workflow
   triggers, notifications) — "only run on test/dev" isn't a safeguard
   without evidence the target actually is one. Its own tells (worrying about
   preserving CSRF tokens, adding delays "so SAP doesn't break") show its
   author knew it produces real, backend-accepted transactions, not a
   simulation. Led directly to the next item as the safe alternative.

---

## Field validation probing — the safe alternative to a submit fuzzer

Answers "what would break this field" without ever clicking Submit, since
native constraint-validation signals (`checkValidity()`/`validationMessage`,
`aria-invalid`) and a blur-triggered custom validator are pure client-side
DOM state — no network request, no backend side effect.

**New: `extension/src/learn/validate.ts`**
- `probeValueFor(el)` — reads the element's LIVE constraints (`required`,
  `maxLength`, `min`/`max`, `type=email/url`, `pattern`) and picks one real
  boundary/invalid value to try. No capture-time attribute plumbing needed.
- `probeFieldValidation(targets)` — per field: **focus** → fill → **blur**
  (so on-blur validators actually fire — a real bug was caught and fixed
  here: `.blur()` is a no-op unless the element currently has focus, in
  jsdom *and* real browsers) → read `checkValidity()`/`validationMessage`/
  `aria-invalid`/`aria-describedby` text → restore the original value
  exactly. Credential fields excluded twice over (caller + hard backstop).
  Never calls `submit`/`.requestSubmit()`/clicks the submit button anywhere.

**Wired end-to-end:** `content.ts` (`LEARN_PROBE_VALIDATION`) →
`messaging/learn-bridge.ts` → `orchestrator.ts`'s `learnForm()` (probes every
plain fillable field after capture, logs flagged fields) →
`LearnOutcome.validation` → persisted on the proposal
(`backend/src/services/proposal-store.ts`) so it's visible in Review
alongside coverage and dry-run.

**Honest limit, not closed:** server-side-only validation messages, since
those are by definition only computable by an actual submit. Not something
to fuzz around with automated submissions — a human's deliberate, informed,
one-at-a-time call on a confirmed-safe system, never an automated loop.

18 new tests in `validate.test.ts`, including an explicit assertion that no
submit/click ever fires.

---

---

# 2026-08-10

## Live-trace debugging pass — 4 real bugs found and fixed

The user pasted two real backend `/trace` dumps from actual learn runs (a
"Competitive Intelligence" routes/pricing form and a "Create Contact" form
with nested add-email/add-phone/add-social repeatable sections). Reading the
trace end-to-end surfaced four real, distinct bugs — not from guessing, from
the evidence in the log itself. All four are in
`extension/src/learn/orchestrator.ts` and `extension/src/ui/learn.ts`.

**Bug A — every add-row click was wrongly flagged "irreversible".**
`walk()`'s post-revert integrity check ran unconditionally after every
`clicked` trigger, including `add-row` triggers whose `revert()` is a
deliberate no-op ("a repeatable row is additive — keep it"). Every single
add-row click was therefore flagged as having "not fully reverted", drowning
out the genuinely rare case (a "Load More"-shaped button) the check exists
for. Confirmed live: 9 flagged irreversible probes in the pasted trace, every
one an add-email/add-phone/add-social click. **Fix:** only run the integrity
check when `tr.activation.kind !== 'add-row'`.

**Bug B — exploration depth ceiling too shallow for real nested forms.**
`maxDepth` defaulted to 2. The Create Contact form's add-email → add-phone →
add-social → country-code select → country-search chain is 4 hops deep for
an ordinary, non-exotic repeatable-section form — 7 triggers hit the ceiling
in the pasted trace with more behind them. **Fix:** default bumped to 4,
still bounded by the same attempts budget.

**Bug C — the most consequential: duplicate-locator field loss from a
compound dedup key.** The module-level `key()` function used
`` `${locator}::${accessibleName}` ``. A control's `accessibleName` is
partly derived from proximity/section labels that can shift as the page
grows (e.g. adding a row changes what an earlier field's nearby label
resolves to) — so the exact SAME physical control, same locator, gets
re-merged under a second name on a later capture. That collided as a
"duplicate locator" at coverage-assembly time and one of the two silently
lost. Confirmed live: the pasted trace showed 24 fields dropped as "MISSED —
duplicate locator", pulling coverage down to 57% (32/56, gated "NEEDS
REVIEW"). **Fix:** `key()` is now the locator alone (falling back to
`` `::${accessibleName}` `` only in the pre-existing degenerate case of an
empty locator). Regression test added: two sibling triggers reveal the same
locator under two different names — the second must not duplicate or
overwrite the first-seen name, and a genuinely new field revealed alongside
it must still be captured.

**Bug D — stale cross-form AI-prompt state leak (UI layer).** The pasted
trace's Create Contact AI explore-suggest prompt referenced nonsensical
"MISSING fields: new-enquiry-new, new-enquiry-enquiry" — belonging to an
unrelated, earlier form. `extension/src/ui/learn.ts` kept `lastMissed`/
`lastResults` in module state across runs, only clearing them from the
explicit "Learn another form" button — not when the operator simply retyped
a different `formId` without clicking that button. **Fix:** added
`lastFormId` tracking; `runLearn()` now resets `lastMissed`/`lastResults`
whenever the current `formId` differs from the last one learned.

No user test infrastructure exists for any `ui/*.ts` file (confirmed: no
`*.test.ts` anywhere under `src/ui`), so Bug D's fix has no automated
regression test — an honest, flagged gap, not silently skipped.

Verification after all four fixes: `npx tsc --noEmit` clean, full extension
suite **342/342** passed (2 new tests added: the add-row-never-irreversible
regression for Bug A, and the same-locator-drifted-name dedup regression for
Bug C).

**Re-tested live, and a fifth real bug surfaced from it (Bug E).** Rebuilt
bundles were loaded and re-run against the same Create Contact form. BIND
coverage confirmed the Bug C fix: **100% (53/53), gate PASS** — up from
57% (32/56, "NEEDS REVIEW") pre-fix. But the operator then reported: "its
keep on clicking the add button and checking the same rows again and again."

**Bug E — the same add-row button kept getting re-clicked across sibling
branches.** An add-row trigger's button never disappears after being
clicked (it's additive, not a toggle), so `collectTriggers()` rediscovers it
at every depth level and from every sibling branch of the exploration walk.
The existing `parentPath` dedup only blocks re-clicking a trigger within its
OWN ancestor chain — it does nothing when a SECOND, independent add-row
trigger (e.g. "Add Phone") gets driven once as a nested side effect of
exploring "Add Email"'s branch, then gets driven AGAIN when the outer loop's
own iteration reaches it directly. Each re-click just adds another empty,
structurally-identical row (a repeatable row's fields are the same shape
every time; the actual per-row data is handled separately by
`detectRepeatGroups()` at the end of `learnForm()`), for zero new
information — exactly matching what the operator watched happen live.
Directly caused by Bug B's `maxDepth` bump (2→4): more depth means more
branches revisit the same never-disappearing buttons.

**Fix:** a `clickedAddRow: Set<string>` tracked globally for the whole
`exploreReveals()` call (not per-branch, like `seen`/`merged`) — an add-row
trigger is skipped once its locator has been clicked anywhere in the run.

**Regression test added, verified TDD-style** (temporarily reverted the fix,
confirmed the test fails exactly as expected — `css:#b` clicked twice
instead of once — then restored the fix and confirmed it passes): two
independent add-row triggers, one nested inside the other's exploration
branch; asserts each is driven at most once for the whole run.

Verification: `npx tsc --noEmit` clean, full extension suite **343/343**
passed. Bundles rebuilt (`node build.mjs`) — the fix is live in `dist/`,
needs a reload of the unpacked extension in Chrome to take effect.

---

# 2026-08-11

## Re-tested live again — Bug E confirmed fixed, one more real bug found (Bug F)

A fresh trace on the same Create Contact form showed each of
`add-email`, `add-phone`, `add-social`, `IN+91` firing exactly once (what
the operator had reported as "clicking 3+ times" was 3 *different* add
buttons, one click each — correct behavior, not a bug). Coverage held at
100%.

But the dry-run's 6 misses included 4 nonsense field names: `"Professional
Information Professional"`, `"Professional Information Information"`,
`"Phone Numbers Phone"`, `"Phone Numbers Numbers"` — a section heading
fused with fragments, matching no real field on the page.

**Bug F — a hidden library-internal "bubble" input was captured as a real
field.** `visible()` is defined as `el.getClientRects().length > 0` — a
layout-box check, not an actual-visibility check. Radix-style (and similar
headless-UI-kit) checkboxes/radios render a real, visible, styled control
(already captured correctly on its own) *plus* a native `<input
type="checkbox">`/`<input type="radio">` kept only to sync hidden native
form state — invisible via `opacity:0`/transform, not `display:none`, so it
still has a layout box and slid straight through `visible()`. The library
itself marks it `aria-hidden="true"` (Radix's own documented pattern). With
no real `<label>`, capture fell back to proximity/section-fusion naming and
produced a phantom field whose `getByLabel` locator could never resolve to
anything — hence "field not found" at dry-run, and a garbage name in the
proposal.

**Fix:** both the standard-controls sweep AND the native radio-group
clustering pass now skip any element with `aria-hidden="true"` — in BOTH
`extension/src/learn/capture.ts` and its Playwright-side twin
`runner/src/extract.ts` (found and fixed in both, matching the project's
established two-pipeline parity discipline). `aria-hidden` is the library's
own explicit signal that an element isn't meant to be operated on directly,
so this is standards-respecting, not a heuristic guess.

4 new regression tests added (2 per package): a real styled checkbox next
to an aria-hidden bubble sibling (the real one is captured, the bubble is
not), and an aria-hidden radio pair (excluded before it can even be
clustered into a phantom button-group).

Verification: `npx tsc --noEmit` clean in both packages, extension suite
**345/345**, runner suite **264/264**. Bundles rebuilt.

---

## Verification status (as of 2026-08-11, end of latest work)

| Package | tsc --noEmit | vitest | Notes |
|---|---|---|---|
| extension | clean | 345 passed | all 6 bundles build; +3 tests since 08-09 (Bug A, Bug C, Bug F ×2) |
| shared | clean | 78 passed | |
| runner | clean | 264 passed | includes jsdom-based extract.test.ts; +2 tests for Bug F |
| backend | clean | 24 passed | |

---

## Open / blocked (the CEO's 4 asks — tracked as tasks #37–40)

All four are blocked on the same thing: none of them can be validated further
without live access to a real target. The extension's learner itself needs
**no** access from outside — it runs entirely through the side-panel UI in
the user's own Chrome. Live access is only needed for the *targets*
themselves:

1. **SAP GUI Test Runner** — `npm run sap-recon` ready, never run against a
   real SAP GUI screen yet.
2. **Fiori UI5 Test Runner** — SAPUI5-informed fixes built (token-tray,
   unstable-id exclusion), never validated against a genuine Fiori screen.
3. **SAP Web GUI orchestration, TIP → CALM** — architecture understood
   (Cloud ALM pulls test tools in via a registered Landscape Management
   endpoint, a push model), nothing built.
4. **CALM test-case creation demo** — blocked on CALM access; UI-driving vs.
   the documented REST API is a live decision point, not yet resolved.

**Next concrete step, whenever ready:** open the target (SAP GUI screen,
Fiori screen, or CALM) in a normal Chrome with the extension loaded, click
**Learn** in the side panel — same flow already proven against TIP this
session.
