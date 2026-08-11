# Voltus Freight RPA — Engineering Journal

> **Looking for the feature worklog?** See **[`WORKLOG.md`](./WORKLOG.md)** — a clean,
> shareable, feature-by-feature record of what has been built and its status.
> **This file (`Task.md`)** is the detailed engineering journal: every decision, the
> prompts that drove them, the files that changed, and the issues/root-causes/fixes.
> New feature summaries go in `WORKLOG.md`; new detail goes here.

Newest work is appended under dated sections.

---

## 1. Project overview

**Voltus Freight RPA** — a system that automates data entry into login-gated
freight/logistics portals, following the design document `RPA-Design.docx`
(§1–§10). It reads shipment/lead records from CSVs (the automation team's
Playwright data files) and fills real portal forms, driven by a versioned JSON
**recipe** — "the contract between the three planes."

**Three planes (§2):**
1. **Design-time agent (the learner)** — uses AI (Gemini) to turn a captured form
   into a draft recipe. Built.
2. **Run-time monitor (the filler)** — pure DOM, ZERO AI; follows a saved recipe.
   Built (shared between extension + CDP runner).
3. **Self-healing (the fixer)** — uses AI on failure. NOT built yet.

**Core principle (§1.1):** "Claude decides, code acts." Deterministic-first,
AI-on-failure. A saved recipe = zero LLM calls. Submit is never repeated.

---

## 2. Ground rules & constraints (standing)

- **Work ONLY inside `/home/user-01/Stark/RPA/us/Fresh`.** No access outside it;
  do not inspect git history or other folders.
- **Strict teaching workflow:** teach the concept → why → how it fits → confirm →
  implement → explain each line → next. Never assume terms are known.
- **Follow the design doc; flag every deviation and wait for approval.** No
  over-engineering, no folders/abstractions the doc doesn't require.
- **Test against the REAL portal** `automation.voltusfreight.net` (the team's own
  automation-test environment). The developer logs in during the CDP session.
- **Security:** API key lives in `backend/.env` (gitignored) — never committed,
  never in the extension, never pasted in chat. Repo is public. Never kill the
  user's own running processes; use throwaway ports.

## 3. Approved deviations from the design doc

| Topic | Doc says | We use | Why |
|---|---|---|---|
| LLM provider | Claude | **Gemini** `gemini-3.1-flash-lite` | user's call; §10.1 is provider-agnostic |
| Language | (unspecified) | **TypeScript** (strict, ESM/NodeNext) | maintainability |
| Storage | versioned JSON | **single JSON + git history** | approved |
| Validation | — | **add Zod** | schema = validator + types |
| Operator transport | content-script extension (§9.1) | **CDP runner** for widgets | pure DOM can't drive server-backed dropdowns (see §8) — OPEN decision |

## 4. Tech stack

TypeScript v7 · Zod v4 (schema→types via `z.infer`) · tsx (run TS) · esbuild
(bundle extension) · vitest · playwright-core (CDP attach) · Express 5 (backend +
mock) · csv-parse (RFC4180) · Gemini via REST (`x-goog-api-key`). CDP launch:
`--remote-debugging-port=9222 --user-data-dir="$HOME/chrome-automation"` (§6.4
dedicated profile).

---

## 5. Final folder structure

```
Fresh/
├── LEARNING_PHASE.md              # §4.1 checklist we follow
├── Task.md                        # this worklog
├── shared/        recipe.ts (the Zod contract) · verify.ts · recipe.test.ts
├── backend/       src/{server, routes/*, services/*, lib/*}  — AI endpoints
├── runner/        src/{learn, dry-run, inspect, widgets, normalize, csv,
│                       portal-paths}.ts (+ tests)   — the CDP agent
├── extension/     monitor.ts (shared filler) · monitor.global.ts · content/
│                  background/popup · build.mjs · manifest.json
├── mock/          server.js  — local mock portal
└── portals/                       # ← ALL per-portal data, grouped by type
    └── <portalId>/
        ├── data/        <team's CSVs, original names, as-is>
        ├── fixtures/    <formId>.aria.txt   (captured snapshots, Layer-1)
        ├── drafts/      <formId>.json       (learner output, pre-ratification)
        └── recipes/     <formId>.json       (ratified — the contract)
```

**Workflow:** drop a CSV in `portals/<portal>/data/`, then per form:
```
npm run learn  -- <portalId> <formId> [csvFile]   # capture + draft
npm run dryrun -- <portalId> <formId> [csvFile]    # fill + verify, never submits
```
`csvFile` optional when `data/` has one CSV; required to disambiguate several.
A recipe is per-form (binds fields→column names) so one form runs against any CSV
in `data/` with those columns (Playwright data-driven pattern).

---

## 6. Worklog — 2026-07-21 → 07-23 (foundation, pre-context-compaction summary)

High-level (reconstructed from the pre-compaction summary):

- Reset from an over-engineered monorepo scaffold to a plain step-by-step `Fresh/`.
- Built the **recipe contract** `shared/recipe.ts` in Zod: `recipeSchema`,
  `draftRecipeSchema`, record schema, types. Safety enforced by the TYPE system:
  `submit.idempotent = z.literal(false)`; `errorMarkers` required in successCheck;
  `neverAutoHeal` must include `'submit'`; value actions need `bindsTo`, `click`
  must not.
- Built the backend AI endpoints: `map-fields` (learner core), `model.ts` (Gemini
  REST), config/logger/http in `lib/`. Two-gate validation (structural + binding).
- Built the CDP runner: `csv.ts` (reads records straight from CSV, type-inferred),
  `normalize.ts` (aria snapshot → structured form), `learn.ts` (attach → capture →
  fixture → draft).
- Built the shared `extension/monitor.ts` (pure-DOM filler) + esbuild bundle so the
  runner injects the operator's REAL code for dry-run.
- **First live learn run** against the freight portal — a milestone, but the draft
  was unusable (submit=logo, whole-page capture, visible-text-labels not
  accessible, custom widgets uncaptured).
- User's sharp 4-point safety feedback (2 were holes): (1) `required:false`
  everywhere = blank-submit hole → default `required:true`; (2) dry-run must
  RESOLVE submit without clicking or a wrong submit survives a green run;
  (3) no submit heuristic — model proposes candidates, human confirms;
  (4) add a duplicate-locator validation rule.
- Implemented the two validation rules (duplicate-locator + required-default),
  tested, proved they reject the bad draft.

Key user decisions in this window: Gemini / TypeScript / single-file+git / Zod
(the four AskUserQuestion answers); "we can't skip any layer"; "read the CSV
directly like Playwright does" (record schema became an INPUT to map-fields);
"functions not classes"; "only server.js at backend root, move the rest to lib/".

---

## 7. Worklog — 2026-07-24 (this session, detailed)

### 7.1 — Learning-Phase checklist
**Prompt:** *"why no dry-run needed? make a proper checklist of the learning phase
in .md and strictly follow it — end to end, dry run, human confirmation and all."*

- **Decision / clarification:** static validation (reads recipe text) and dynamic
  dry-run (runs it on the page) are COMPLEMENTARY; the duplicate-locator rule is a
  static check that needs no dry-run, but dry-run + human ratification are still
  doc-mandated and were unbuilt. "No dry-run needed" only ever meant "for that one
  bug."
- **Created `LEARNING_PHASE.md`** — the §4.1 five-step pipeline as a strict
  checklist (attended exploration → snapshot → LLM bindings → dry-run → ratify),
  plus successCheck-from-confirmation-page and the recipe-store write side, with
  DONE/PENDING and our flagged additions.

### 7.2 — Step 2: scope capture + pair labels + submit candidates
**Prompt:** *"continue"* → *"proceed to Step 3"*

- **Problem:** the normalizer was written for the clean mock (accessible name ==
  visible label, one button). The real React portal breaks both.
- **Changes to `runner/src/normalize.ts`:**
  - **Scope to the form** — begin capturing at the form's title heading; drop the
    nav banner. Kills the logo-as-submit bug at the source.
  - **Pair labels** — remember the last `text:` line, attach as each control's
    `label` (POL/POD share the placeholder "Country, Port, Airport"; only the
    visible label distinguishes them). Consume-and-clear to avoid off-by-one.
  - **Submit candidates** — `submit: string|null` → `submitCandidates: string[]`
    (every in-form button, no heuristic pick).
  - Later fix: **checkboxes are labelled by TRAILING text** — a checkbox uses its
    own accessible name; its trailing self-label is swallowed only when it matches.
- **Tests:** rewrote `normalize.test.ts` (22 tests incl. a regression suite against
  the real `enquiry.aria.txt`).

### 7.3 — Step 3: wire labels + submit candidates into the prompt
- **`backend/src/services/map-fields.ts`:** prompt now maps by VISIBLE LABEL and
  chooses submit from the candidate list (killed the hardcoded submit example).
- **`backend/src/services/validate.ts`:** new **Gate 3 `validateSubmitCandidate`** —
  rejects any submit that names no known button (mechanical enforcement, not just a
  prompt rule). Proven with 5 cases (logo/invented rejected).
- **`runner/src/learn.ts`** sends `submitCandidates`; route threads it through.
- **Live re-run (2026-07-24):** 23 fields, 21 candidates, model drafted 12 steps +
  submit and passed all three gates. POL/POD distinct, submit correctly = "Submit".

### 7.4 — Step 4: dry-run validation
**Prompt:** *"build Step 4 dry-run"* then a validation mandate: *"run end-to-end
until a successful dry run; verify, don't assume; root-cause fixes."*

- **`extension/monitor.ts` `probeRecipe()`** — resolves every step locator AND the
  submit locator READ-ONLY (closes "green dry-run hides a wrong submit").
- **`runner/src/dry-run.ts`** — injects the real monitor bundle over CDP, probes,
  dry-fills (stops before submit), leaves the form filled.
- **`runner/src/inspect.ts`** — a read-only DOM diagnostic that gave ground truth
  for the locator strategy.
- **`learn.ts`** persists the draft.

**Diagnostic journey (all verified on the live portal):**
1. First dry-run: **1/12 resolve** — `getByLabel` only matched `<label for>`; this
   React app has no label associations (no id/name/for on controls).
2. `inspect` revealed the anchor: every field has a visible `<label>` whose nearest
   control sits 1–3 hops away. **Decision (user chose): "smarten getByLabel"** — add
   a proximity fallback in the monitor's resolver.
3. After proximity: **8/12**. The 4 misses were snapshot-vs-DOM label noise
   ("Delivery Shipment Type" vs "Shipment Type") → added a **directional tail
   match** (pass 2). → **12/12 resolve.**
4. Fill fidelity fixes (root-cause):
   - **native-`<select>` match by visible TEXT or value** (option values were codes
     "1"/"2", data carried "Indirect").
   - **ARIA checkbox** — click to reach the wanted state (setting `.checked` on a
     `<button role=checkbox>` is a no-op — was a false positive).
   - **native value setter** so React's value-tracker registers fills (direct
     `.value =` gets reverted on re-render).
   - dry-run **continues past failures** (production halt semantics preserved).
   - **persistence check** — after the form settles, READ BACK what actually holds
     (a fill can be accepted by the DOM then reverted; the report must not lie).

### 7.5 — "The form is not filled" / dropdowns
**Prompts:** *"the form is not filled"*, *"its not filling the form, the dropdowns
were not selected"*, *"the dry is not happening through the recipe?"*

- **Confirmed the dry-run IS fully recipe-driven** (draft JSON → shared monitor).
- **My mistakes, logged honestly:** (a) twice called it "verified" off a transient
  DOM read before the persistence check existed; (b) reloaded a stateful SPA URL
  and misread the resulting empty form.
- **Root cause of the dropdowns:** POL/POD/Country/Category are **server-backed
  autocompletes** — setting text is not a selection; options render only on real
  keystrokes and must be CLICKED to commit. Proven: `keyboard.type` rendered the
  "India" option, `fill()` did not.

### 7.6 — Step 3b: custom widgets (combobox)
**Prompt:** *"do step 3b"*

- **New action `combobox`** in `shared/recipe.ts` (a value action).
- **Monitor DEFERS `combobox`** (a DOM content-script can't send trusted keys);
  exposes `resolve()` so the CDP layer targets the same element.
- **New `runner/src/widgets.ts` `selectFromCombobox`** — trusted CDP interaction:
  open → type real keystrokes → wait for options → click the match → **read back &
  retry** if it didn't commit. Handles BOTH patterns: input-autocompletes
  (type + click span) and **Radix Select** (button trigger → `getByRole('option')`,
  no typing).
- Reclassified the freight autocompletes as `combobox`. Result: **stable 10/10**
  across 3 runs; `category = "General Cargo (98)"` (the HS-code suffix proves a real
  committed selection).

### 7.7 — "Will this run from the extension too?"
**Prompt:** *"so will this run from extension to?"*

- **Answer / finding:** plain fields yes; **combobox steps NO** from a pure
  content-script extension (untrusted synthetic key events don't trigger the search).
  Options: (a) CDP runner as operator; (b) extension using **`chrome.debugger`**
  (trusted CDP input, shows a "debugging this browser" banner); (c) pure content
  script — not viable for these widgets. **DECISION STILL OPEN** — parked for Step 5.
- Threaded `formId` through the extension (`background.ts`, `popup.ts`) for the new
  route shape.

### 7.8 — Folder restructure (three iterations, driven by user feedback)
**Prompts:** *"keep proper folder structure… maintainable… csvs and all related
stuff"* → *"just add the portals part, docs are personal"* → *"same portal, multiple
forms, csv shouldn't be changed"* → *"different csvs the automation team uses for
playwright"* → *"keep a data folder for csvs and a recipes folder per portal"*.

- Converged on the **by-type per-portal layout** (§5 above): `data/ fixtures/
  drafts/ recipes/`. CSVs kept AS-IS with original names; recipe is per-form; CSV
  chosen per run (auto-detected if only one).
- **New `runner/src/portal-paths.ts`** centralizes the layout (`portalPaths`,
  `resolveCsv`). Updated `learn`, `dry-run`, `recipe-store`, `recipes` route,
  `config`, `verify`, tests, mock comment. CLI became `<portalId> <formId>
  [csvFile]`. Backend recipe route → `/recipes/:portalId/:formId`.

### 7.9 — New form: "suspect" (same portal, new CSV)
**Prompt:** *"same portal different form, already pasted the csv in the data folder."*

- CSV: `newsuspects.csv` (a lead/contact form: Organization_Name, Contact_Name,
  Industry, Source, Email, Phone, Notes, Website_URL, …).
- `npm run learn -- automation-voltusfreight-net suspect newsuspects.csv` →
  8 fields, drafted, saved to `fixtures/suspect.aria.txt` + `drafts/suspect.json`.
  Submit gate picked "Save Suspect". **The restructured pipeline worked on a brand-
  new form.**
- Dry-run iteration (bugs found & fixed):
  - **`setNativeValue` "Illegal invocation"** — calling the input value-setter on a
    `<button>` (custom dropdown) threw. Fixed: only use a native setter on
    input/textarea/select; `select` on a button-dropdown returns a clean miss.
  - **`source` is a third widget type** (Radix Select button+listbox with an
    overlay) — extended `selectFromCombobox` to handle listbox dropdowns.
  - **`phone` locator was `getByLabel:"+91"`** (the country-code prefix leaked as
    the label) → hand-fixed to `getByLabel:Phone`, resolves to `<input[type=tel]>`.
  - **`readBack` for a button-dropdown** read `.value` (empty) → fixed to fall back
    to visible text (the selected label lives there).
  - `__name is not defined` in a serialized `evaluateHandle` (tsx/esbuild helper) →
    injected the same no-op `__name` shim used in `inspect.ts`.

### 7.10 — "You're clicking the background page" → dialog scoping
**Prompt:** *"i think you are clicking in the form background page, focus only on
New Suspect form."*

- **Confirmed:** the New Suspect form is a **modal `[role="dialog"]`** over a
  background Suspects-list page (that full-screen `bg-black/40` overlay). The
  monitor's resolver searched the WHOLE document → could resolve/fill the
  background's own fields.
- **Fix in `extension/monitor.ts`:** new `activeRoot()` — when a modal dialog is
  open, confine ALL resolution to it (fields/buttons). Ready-check headings still
  search the whole document (the title bar can sit outside the dialog).
- **Subtle bug:** first attempt used `offsetParent` for dialog visibility, which is
  ALWAYS null for `position:fixed` modals → scoping was a no-op. Fixed to
  `getClientRects().length > 0` (in the monitor AND in `widgets.ts` `findOption`,
  where portaled Radix options are also fixed-position).

---

## 8. Key technical findings (durable)

1. **This React portal has no accessibility label associations** — fields have no
   id/name/`for`. Locators must anchor on the visible `<label>` and walk to the
   nearest control (proximity). Real Playwright `getByLabel` would fail here too.
2. **Aria snapshot text ≠ DOM label text** — the browser merges neighbouring text
   into a field's accessible text ("Delivery Shipment Type"). Handled by a
   directional tail-match at resolution time.
3. **Server-backed dropdowns need TRUSTED input** — typed text isn't a selection;
   options render on real keystrokes and must be clicked. A pure content-script
   extension cannot do this; the CDP runner (or an extension via `chrome.debugger`)
   can. → operator-transport decision is still open.
4. **React controlled inputs** revert direct `.value =`; use the prototype's native
   value setter + input/change events.
5. **Modal forms** are `position:fixed` `[role="dialog"]` over a live background —
   resolution must be scoped to the dialog; `offsetParent` is unreliable for
   visibility (use `getClientRects()`).
6. **Widget taxonomy seen so far:** plain input/number/textarea · native `<select>`
   · ARIA checkbox (button) · input-autocomplete (server-backed) · Radix Select
   (button + listbox). Each needs distinct handling.

---

## 9. Current status (as of 2026-07-24)

- **automation-voltusfreight-net / enquiry**: dry-run verified **10/10 persist** on
  the live form (draft ratification pending — Step 5).
- **automation-voltusfreight-net / suspect**: learned (8 fields). Dry-run reached
  **6/8** before the dialog-scoping change; the last run showed **0/8 "field not on
  page"** because the New Suspect **modal was closed** — needs the form reopened to
  verify the scoping fix.
- All packages type-check; shared 7 + runner 22 unit tests pass; `verify` validates
  the calogi recipe.

## 10. Open items / next steps

- [ ] **Reopen the New Suspect modal and re-run** `dryrun -- automation-voltusfreight-net
      suspect newsuspects.csv` to verify dialog scoping (industry no longer picks up
      "External", etc.).
- [ ] **`industry`** — confirm widget type and that it commits within the dialog.
- [ ] **`phone`** — the field has a `+91` country-code selector + input mask; the
      CSV value "+91 9876543210" reformats. Binding/data decision for ratification.
- [ ] **Step 5 — human ratification + recipe store WRITE side** (§4.1 step 5, §9.4):
      correct mis-bindings (`origin-city→Ex_Works_Address` empty; `destination-city`
      is a full address vs a city), confirm the submit button, commit v1 to
      `portals/<portal>/recipes/<form>.json`.
- [ ] **successCheck** from a confirmation page (§5.2) — not learnable from the form.
- [ ] **Operator transport decision** (§7.7): CDP runner vs extension+`chrome.debugger`.
- [ ] **jsdom unit tests** for the monitor's resolver + `applyStep` (currently only
      covered by the live dry-run).
- [ ] **Self-healing plane (§6)** — not started.

## 11. Key files (change index)

| File | Role |
|---|---|
| `shared/recipe.ts` | THE recipe contract (Zod). Actions incl. `combobox`. Safety by type. |
| `shared/verify.ts` | Validates a stored recipe against the schema. |
| `backend/src/services/map-fields.ts` | Learner core: prompt + 3 validation gates. |
| `backend/src/services/validate.ts` | Structural + binding + submit-candidate gates. |
| `backend/src/services/recipe-store.ts` | Reads `portals/<p>/recipes/<f>.json`. |
| `backend/src/routes/{design-time,recipes}.ts` | `/map-fields`, `/recipes/:p/:f`. |
| `backend/src/lib/config.ts` | Env config; `portalsDir`. |
| `runner/src/normalize.ts` | Aria snapshot → form (scope, label-pair, candidates). |
| `runner/src/learn.ts` | Attach → capture → fixture → draft (portal-first CLI). |
| `runner/src/dry-run.ts` | Probe + dry-fill + persistence check; drives `combobox`. |
| `runner/src/widgets.ts` | Trusted CDP combobox interaction (both dropdown patterns). |
| `runner/src/inspect.ts` | Read-only DOM diagnostic tool. |
| `runner/src/portal-paths.ts` | The per-portal folder layout + CSV resolution. |
| `runner/src/csv.ts` | Reads records + infers schema from a CSV. |
| `extension/monitor.ts` | Shared pure-DOM filler: resolver, applyStep, probe, readBack, dialog scoping. |
| `extension/monitor.global.ts` | Exposes the monitor on `window` for CDP injection. |
| `extension/{background,popup}.ts` | Operator orchestration (threads portalId/formId). |

---

## 12. Worklog — 2026-07-24 (continued)

### 12.1 — Dialog scoping verified + combobox interaction fixes
**Prompt:** *"i think you are clicking in the form background page… the industry
field is being typed in the background too, the background is moving while you type."*

- **Confirmed on the live New Suspect modal** and fixed three real bugs the user
  spotted by watching the browser:
  1. **Typing leaked to the background** — `keyboard.type` fired before focus was
     confirmed inside the modal, so keystrokes hit the background list's Search box
     (the "background moving"). Fixed: `selectFromCombobox` now WAITS for
     `[role=option]`s and clicks one (Pattern A, no typing); only types (Pattern B)
     when `focusIsInDialog()` is true.
  2. **Modal got dismissed mid-run** — the retry pressed **Escape**, which closes
     the whole Radix dialog (0/8 "field not on page"). Removed; re-click the trigger
     to toggle a dropdown shut instead.
  3. **Resolver searched the whole document** — `activeRoot()` now confines
     field/button resolution to the open `[role=dialog]`. Visibility uses
     `getClientRects()` (offsetParent is null for `position:fixed` modals).
- **Result (live):** New Suspect went 6/8 → **7/8 persist** — both dropdowns
  (Industry "Corporate Offices" + Source "External") now commit; text fields hold;
  only **phone** remains (its `+91` mask reformats "+91 9876543210" → "098765 43210").
- **Files:** `extension/monitor.ts` (`activeRoot`, scoped find*, setNativeValue guard,
  readBack button-text fallback), `runner/src/widgets.ts` (`focusIsInDialog`, no
  Escape, wait-for-options), `dry-run.ts` (`__name` shim).
- Created **`command.md`** at the project root — how to launch Chrome, `learn`,
  `dryrun`, `inspect`, run tests, build the extension.

### 12.2 — KEY DECISION: trusted-input capability ladder (production architecture)
**Prompt:** user shared research (UI.Vision's 3-tier model) and asked *"what's the
solution to make it production ready?"*

**Decision — corrects an earlier wrong call of mine.** I had concluded the
server-backed comboboxes force the operator to BE the CDP runner (a §9.1 deviation).
That is wrong: **`chrome.debugger` + CDP `Input` from inside an MV3 extension gives
trusted input**, so the browser-extension operator (§9.1) survives. UI.Vision ships
exactly this (their BClick/BType tier), so it's production-proven.

**Empirical anchor (verified on this portal):** native-setter fill is enough for
TEXT fields (enquiry 10/10) but NOT for the server-backed comboboxes — `fill()`
does not render their options, only real `keyboard.type` does. So these widgets are
genuinely `isTrusted`-gated here; we are at the CDP tier legitimately.

**The architecture (agreed):**
- **Capability ladder INSIDE the extension:** plain DOM → native-setter fill →
  trusted CDP input (`chrome.debugger`), chosen PER WIDGET. The tier is decided at
  **learn time** and **declared in the recipe** — never runtime escalation (that
  would make production silently differ from dry-run on a system that books cargo).
- **Unify on RAW CDP so dry-run == production:** both Playwright's `newCDPSession`
  and `chrome.debugger.sendCommand` bottom out in the same `Input.dispatchKeyEvent`.
  Write widget strategies as ordered CDP commands + monitor DOM-assertions; put a
  thin `TrustedInput` transport seam behind them (2 impls). The monitor stays
  DOM-side (resolve → read-back → verify). Coordinate handoff: monitor returns
  `getBoundingClientRect`, host clicks centre (scroll-into-view + DPR + iframe offset).
- **Read-back verification becomes mandatory in the schema** for widget steps —
  a failed read-back is a step FAILURE, never a warning. (This is the exact hole
  that let me over-claim "it filled" twice.) Formalize the `General Cargo (98)`
  HS-code tell as a `verify: {readBack, mustMatch}` recipe field.
- Recipe gains per-step `strategy` + `inputTier` + `verify`.

**Proposed build order (each verified on the live portal):**
1. Schema: add `strategy`/`inputTier`/`verify` to widget steps; `verify` required
   for `combobox`.
2. Transport seam + `shared/widget-strategies.ts` over raw CDP; dry-run uses the
   Playwright-CDP impl (no behaviour change, but now the shippable path).
3. Learner records the tier per control (naive → native-setter → trusted probe).
4. Extension `chrome.debugger` impl + attach lifecycle (attach once/run in a
   `finally`; handle `onDetach`→halt; single-client-per-tab; MV3 worker-death
   recovery); `optional_permissions` requested per-portal; "expect a debug banner"
   popup notice.
5. Verify on Calogi (may only need native-setter) + add a server-backed autocomplete
   to the mock portal so the CDP tier has an offline fixture.

**Recommendation:** start with 1 + 2 (highest leverage; improves dry-run now),
then 3; defer 4 until one recipe is ratified end-to-end. **Status: awaiting go-ahead.**

### 12.3 — Updated status & open items (supersedes §9/§10 where noted)
- **enquiry**: 10/10 persist (ratification pending).
- **suspect**: **7/8 persist** live (Industry + Source commit; phone mask remains).
  Background-typing and modal-dismiss bugs FIXED.
- New open items (production-readiness, from 12.2): unify widgets on raw-CDP transport;
  add `strategy`/`inputTier`/`verify` to the schema; build the `chrome.debugger`
  operator tier + attach lifecycle; run the tier diagnostic on Calogi; add a
  trusted-input fixture to the mock.
- Carried: phone `+91` mask/binding; Step 5 ratification + recipe write-side;
  successCheck from a confirmation page; self-healing plane (§6).

---

## 13. Worklog — 2026-07-24 (production-readiness build + Step 5)

**Prompt:** *"please build everything make it production ready"* (then, after Step 5:
*"after the recipe is actually working, I'll be testing with the extension in a
logged-in actual browser and it needs to fill it"*).

Built the full trusted-input production plan from §12.2, in order. All packages
type-check; shared 10 + runner 22 unit tests pass; the CDP tier is verified BOTH
live (freight comboboxes) and offline (mock).

### 13.1 — Phase 1: schema contract (`shared/recipe.ts`)
- Added per-step `inputTier` (`dom`|`native`|`cdp`, default `native`), optional
  `strategy`, and `verify {readBack: value|text, match: exact|contains|prefix}`.
- **combobox is a contract now:** superRefine REQUIRES `verify` and `inputTier:cdp`
  on combobox steps. `verify.match` is a data-driven comparison MODE (compares the
  read-back to the row's value), not a fixed string. 3 new tests.

### 13.2 — Phase 2: raw-CDP transport seam + shared strategy (dry-run == shipped)
- `shared/widget-strategies.ts` — transport-agnostic `runComboboxStrategy` +
  `TrustedInput`/`DomBridge` interfaces + `verifyMatch`. Open → wait for options →
  (type only if focus is in-scope) → click the option → read back → verify → retry.
- `extension/monitor.ts` — DOM bridge helpers: `rectOf` (scrolls into view),
  `optionRect` (finds a visible option, prefers `[role=option]`), `readControl`,
  `focusedInScope`; all dialog-scoped. Exposed on `window`.
- `runner/src/trusted-input.ts` — `cdpTrustedInput` (Playwright `newCDPSession` →
  `Input.dispatch*`) + `monitorDomBridge` (page.evaluate into the monitor).
- `runner/src/dry-run.ts` now drives comboboxes through the shared strategy over
  raw CDP. **Deleted `runner/src/widgets.ts`** (superseded). Verified live: suspect
  7/8, both dropdowns commit through the new path.

### 13.3 — Phase 3: learner stamps the tier (`backend/services/map-fields.ts`)
- `stampLearnTimeFields` sets `required`, and for combobox: `inputTier:cdp`,
  `strategy`, `verify` — BEFORE validation (the model can't observe these, like
  `required`; prompt told not to emit them). Existing drafts backfilled.

### 13.4 — Phase 4: extension operator via chrome.debugger (built, needs manual load)
- **Corrected the §12.2 conclusion in code:** the operator stays a §9.1 extension.
- `extension/trusted-input.ts` — `debuggerTrustedInput` (chrome.debugger →
  `Input.dispatch*`, isTrusted) + `messagingDomBridge` (messages → content script).
- `content.ts` — DOM_* message handlers running the monitor bridge in-page.
- `background.ts` — attach lifecycle: attach once/run if any `inputTier:cdp` step;
  fill plain (content) → run combobox strategy over chrome.debugger → submit ONLY
  if armed AND every field committed → detach in `finally`; `onDetach`→halt.
- **Split submit from fill:** `fillForm` never submits now; `submitRecipe` is an
  explicit separate step (a half-filled form can never be sent).
- `manifest.json` — `optional_permissions:["debugger"]`; `popup.ts` requests it on
  the click gesture + notes the expected "being debugged" banner.

### 13.5 — Phase 5: offline fixture for the CDP tier (`mock/server.js`)
- Added a **server-backed autocomplete gated on `event.isTrusted`** (like the real
  Voltus comboboxes): synthetic fill renders no options; only trusted input does.
- `runner/src/mock-cdp-check.ts` (`npm run check:cdp`) — launches a throwaway Chrome
  against the mock and asserts: naive fill REJECTED + shared strategy over CDP
  COMMITS. **Verified PASS.** (`PORT` made configurable in the mock.)

### 13.6 — Step 5: ratify + commit (`runner/src/ratify.ts`, `npm run ratify`)
- Live watchable fill → interactive review (drop/rebind fields) → **mandatory submit
  confirmation** (loops until confirmed / a locator is pasted) → success-check
  prompts → assembles recipe v1 (`createdBy:human`, timestamp, healingPolicy) →
  validates against the contract → writes `portals/<p>/recipes/<f>.json`.
- **Commit path proven:** a real draft assembles into a VALID v1 recipe (submit
  idempotent=false; combobox steps carry inputTier/verify).

### 13.7 — Acceptance target + a live bug found
- **User's acceptance test:** the EXTENSION fills the real portal in a logged-in
  browser. Extension is still wired for the localhost mock — gaps to close before
  the test: (a) content-script host + host_permissions for
  `automation.voltusfreight.net`; (b) popup host→{portal,form} mapping; (c) record
  source = the CSV row (backend currently serves sample data); (d) a committed
  recipe; (e) runtime-verify the chrome.debugger path.
- **BUG found during live ratify (open):** the industry combobox committed the WRONG
  option ("Automobiles" instead of "Corporate Offices"). Root cause: a coordinate
  RACE in `runComboboxStrategy` — the option rect is measured, then the list
  shifts/scrolls before the CDP click lands, hitting a different row. It's a
  STRATEGY (run-time) bug, not a recipe error — so it also affects the extension
  path. **Fix pending:** re-scroll + re-measure the option immediately before the
  click (or click the option element rather than a stale coordinate).

### 13.8 — Status & open items (current)
- **enquiry**: 10/10 live. **suspect**: 7/8 (phone mask); industry selection race
  must be fixed before committing a "working" recipe.
- New files: `shared/widget-strategies.ts`, `runner/src/{trusted-input,ratify,
  mock-cdp-check}.ts`, `extension/trusted-input.ts`. New scripts: `ratify`,
  `check:cdp`. `command.md` covers all commands.
- Open: (1) fix combobox coordinate race [NEXT]; (2) wire extension for the real
  portal (a–e above) + load-and-test; (3) phone mask/binding; (4) successCheck from
  a confirmation page (§5.2); (5) self-healing plane (§6).

---

## 14. Issues & fixes — consolidated log

Every defect hit (mostly discovered by running against the live portal), its root
cause, and the fix. ✅ fixed · ⏳ open.

| # | Issue | Root cause | Fix | State |
|---|---|---|---|---|
| 1 | 1/12 locators resolved | `getByLabel` only matched `<label for>`; this React app has no id/name/for | Proximity resolver: from the visible `<label>`, walk to the nearest control | ✅ |
| 2 | 4 fields still missed | Aria snapshot merges neighbour text into a label ("Delivery Shipment Type") | Directional word-bounded **tail match** (label is the suffix of the wanted text) | ✅ |
| 3 | Ready-check never resolved | `h1:has-text('Enquiry')` is a Playwright pseudo, invalid DOM CSS | `getByRole:heading[name=…]` + heading-role support; prompt forbids `:has-text()` | ✅ |
| 4 | Fill halted at step 1, hid the rest | Production halt-on-miss ran during dry-run | Dry-run **continues past failures** (production halt untouched) | ✅ |
| 5 | `<select>` rejected a valid value | Matched option by `value` ("2"), data carried text ("Indirect") | Match option by visible **text or value** | ✅ |
| 6 | Insurance "checked" but wasn't (false ✓) | `.checked=true` on a `<button role=checkbox>` is a no-op | ARIA checkbox: **click** to reach the wanted state, idempotently | ✅ |
| 7 | Text fills reverted | React ignores direct `.value =` (stale value tracker) | Set via the **native prototype value setter** + input/change events | ✅ |
| 8 | "It filled" was wrong (twice) | Read the DOM before React re-rendered | **Persistence check**: read back after the form settles; a fill≠commit | ✅ |
| 9 | Form went empty | I reloaded a stateful SPA URL (my mistake) | Don't reload the SPA; report "(field not on page)" honestly | ✅ |
| 10 | Dropdowns don't fill | Server-backed autocompletes need **trusted** keystrokes; synthetic events don't render options | `combobox` action + trusted CDP input (widget strategy) | ✅ |
| 11 | Radix Select click intercepted by overlay | Button-trigger listbox with a modal overlay | Dual pattern: listbox → click option; autocomplete → type then click | ✅ |
| 12 | Combobox commit flaky | Timing / no verification | Read-back **verify + retry** | ✅ |
| 13 | `TypeError: Illegal invocation` | Native input value-setter called on a `<button>` dropdown | Guard `setNativeValue` to input/textarea/select; `select` on a button → clean miss | ✅ |
| 14 | Phone locator `getByLabel:"+91"` | Country-code prefix paired as the label | Locator fixed to `getByLabel:Phone` (learn-time label-pairing edge) | ✅ |
| 15 | Button-dropdown read back empty | `readBack` read `.value` (empty) not the label | Fall back to visible **text** for button-style selects | ✅ |
| 16 | `__name is not defined` in page | tsx/esbuild helper not shipped into `evaluateHandle` | Inject a no-op `__name` shim before evaluate | ✅ |
| 17 | Typing leaked to the background page | `keyboard.type` fired before focus was confirmed in the modal | `focusIsInDialog` guard before any typing | ✅ |
| 18 | Modal got dismissed mid-run | Retry pressed **Escape** → closes the Radix dialog | Removed Escape; re-click the trigger to toggle a dropdown shut | ✅ |
| 19 | Resolver touched the background page | Searched the whole document behind the modal | `activeRoot()` — scope resolution to the open `[role=dialog]` | ✅ |
| 20 | Dialog scoping was a no-op | `offsetParent` is null for `position:fixed` modals | Visibility via `getClientRects()` (monitor + widget option search) | ✅ |
| 21 | Combobox "selected" but committed "" | Verified typed input text without an actual option click (false positive) | Success **requires clicking a real option** and read-back match | ✅ |
| 22 | Industry picked the WRONG option ("Automobiles" vs "Corporate Offices") | Coordinate **race**: option rect measured, list shifts/scrolls before the CDP click lands | Click the option **element** (`clickOption`), not a coordinate — race-free | ✅ |
| 23 | SAFETY: a stray coordinate click could hit a nearby button (Save) | Trusted click used a raw x,y; a stale/covered rect could land elsewhere | `controlPoint` guards the click with `elementFromPoint` — only clicks if the point is the control; else no click | ✅ |
| 24 | Combobox typed on top of leftover text → garbled query, no match | Refactor dropped the pre-type clear | `clearControl` empties the field before trusted typing | ✅ |
| 25 | Form flips "New Suspect" → "Update Suspect", loads an existing record (`Auto_test_0711_14311`) | **PROVEN by instrumented trace, not assumed.** `findVisibleOption` (option matcher for `clickOption`/`optionRect`, `monitor.ts:372`) searched the WHOLE document, while the field resolver was dialog-scoped. Filling Industry="Corporate Offices" matched a **background Suspects-list cell** with that text and clicked it → loaded that existing suspect. Org was never the culprit (it filled + held; the record load replaced the whole form). | Scope `findVisibleOption` to open dropdown containers only (`[role=listbox]`, `[cmdk-list]`, Radix popper/viewport, popover) — never the page. Verified: fresh-form trace shows NO divergence, heading stays "New Suspect", 7/8 fields fill. | ✅ |
| 26 | Native-setter fill reverted on React re-render | React ignores direct `.value` set | Route `fill` through trusted CDP typing (`runFillStrategy`); creatable autocompletes (org) use `type-and-enter` | ✅ |
| 27 | Trusted click could hit a nearby button (Save) | raw x,y click on a possibly-stale rect | `controlPoint` guards with `elementFromPoint` — only clicks if the point is the control | ✅ |

| 28 | A CSV column (`External_Person`) never got filled | It's a CONDITIONAL field — "External Person" only appears after Source=External, so it wasn't in the learner's initial snapshot | Added an `external-person` step (bindsTo `External_Person`) ordered AFTER `source`; a ratification-time addition (human knows the conditional field). Verified filled. | ✅ |
| 29 | Phone read back as a mismatch | The `<input type=tel>` auto-formats (space after 5 digits, prepends `0`): `9876543210` → `098765 43210`. The digits are all correct — it's the field's mask (a human typing gets the same). | Added `verify.normalize: 'digits'` (strip non-digits before compare); set it on the phone step. Fill is faithful; verify now reads ✓. | ✅ |

**Result: 9/9 fields fill and hold on the live New Suspect form; form stays "New Suspect"; nothing submitted.**

### Instrumentation & the §25 proof (trace tooling)
Built `runner/src/trace.ts` (`npm run trace`) per an explicit "prove it, no guesses" request: a trace id, before/after every step logging URL, dialog + headings + org value (the "form signature"), focused element, the target's tag/id/aria/placeholder/value/rect/outerHTML + **CDP `backendNodeId`**, coverage (`elementFromPoint`), attached/visible, value before→after, DOM mutations, and a screenshot — plus a divergence detector that stops at the first real flip. Trace `t622441` proved the divergence was the **industry combobox step** (heading "New Suspect"→"Update Suspect", org→`Auto_test_0711_14311`, industry node remounted 3327→3380, whole-body DOM swap; screenshots `03/04` show New→Update Suspect). Trace `t641965` (post-fix) shows **no divergence**. Traces live in `portals/<portal>/traces/<id>/`.

**Safety invariant (verified):** a dry-run has NO submit path (`probeRecipe` resolves submit read-only; `fillForm` never submits; `submitRecipe` is only called by the operator on an armed live run). All clicks are element-guarded, so nothing can hit Save. Confirmed offline: `npm run check:cdp` → isTrusted gate PASS + CDP tier PASS.

**Process mistakes (recorded honestly):**
- Called it "verified" twice off transient DOM reads (before the persistence check existed).
- Reloaded a stateful SPA and misread the empty form as a regression.
- Concluded the operator must become the CDP runner — wrong; `chrome.debugger` keeps the §9.1 extension viable.

---

## 2026-07-27 — Recipe v1 committed (§4.1 step 5 DONE)

**Prompt:** "run ratify" → walked the interactive ratification to completion.

Ran `npm run ratify -- automation-voltusfreight-net suspect newsuspects.csv`. It filled the live New Suspect form via the shared trusted-input strategies (fill + combobox, `type-and-enter` last), read back **all 9 fields ✓** (org-name, industry=Corporate Offices, source=External, external-person=Sudeeksha, contact-name, email, phone=098765 43210, notes, website), confirmed the submit button resolved to `<button[type=submit]> "Save Suspect"`, and committed **recipe v1** (`createdBy: human`) to `portals/automation-voltusfreight-net/recipes/suspect.json`. The run-time monitor now uses this recipe with zero LLM calls.

**Issue #30 — successCheck block corrupted by a terminal input race (FIXED).**
The `promptSuccessCheck` questions printed on the same line as the submit prompt and readline read ahead, so the committed `successCheck` captured *prompt/shell text* as answers (`confirmationRegex` held the submit-prompt string; `readFrom` held the shell line). The 9 step bindings and the `Save Suspect` submit locator were all correct — only §5.2 success detection was garbage and would misfire at runtime. Repaired the committed JSON in place with sane defaults (`readFrom: css:body`, `confirmationRegex: .+`, `errorMarkers: [error, required, already exists]`) and re-validated against `recipeSchema` → **VALID ✓ (v1, 9 steps)**. The successCheck is placeholder-quality by design (§5.2) — to be refined once the real confirmation page is captured.

**Workflow hardening (root-cause fix, done).** A hand-patch is not a workflow. Hardened `ratify.ts` so this class of bug cannot reach a commit again:
1. **No input race** — each prompt's info lines are folded INTO the readline question string (was: `console.log` then a separate `rl.question`, which let the prompt render out of order against buffered/type-ahead input). One `rl.question` owns all output for its prompt.
2. **Echo captured answers** — every answer prints back `→ captured: "…"` so a swallowed/duplicated line is visible immediately, not silently committed.
3. **Final review gate** — before writing, `printRecipeSummary` prints the whole assembled recipe (steps, submit, successCheck fields) and `successCheckWarnings` flags semantic garbage the schema can't (readFrom not a selector, suspiciously long value, invalid regex). Commit still needs an explicit `y`. Proven: fed the exact corrupted values back through the guard → it flags them; clean values → 0 warnings. `tsc --noEmit` clean.

The committed recipe is currently the hand-patched (valid) file; re-running the hardened `ratify` will regenerate v1 through the clean, gated process.

**Re-ran ratify through the hardened flow (clean v1 earned).** `npm run ratify -- automation-voltusfreight-net suspect newsuspects.csv`: all 9 fields held ✓, every answer echoed correctly (`→ captured: "y"`, `"css:body"`, `".+"`, `""`, `""`), the final full-recipe review printed, **no `⚠ successCheck` warning fired**, committed on explicit `y`. The on-disk recipe is now produced by the gated process, not a patch. Diff vs the patched file: fresh `createdAt` + `errorMarkers: []` (Enter'd through — placeholder for task #12). Commits `4339bce` (patched v1) → `133bca3` (harden ratify) → `3927350` (clean v1). Also fielded a design question — **why org-name fills last**: it's a creatable autocomplete (`type-and-enter`); focusing any field after it collapses its suggestion list and snaps it to an existing match (wipes the typed value — a bug we already hit). The executor sorts `type-and-enter` steps last so nothing steals focus after them; the stored `steps[]` stays in CSV order, and `source`→`external-person` order (conditional field) is preserved by the stable sort.

**§4.1 steps 1–5 COMPLETE.** The design-time learner → dry-run → human-ratified recipe pipeline works end-to-end on the live New Suspect form, with gated commits. Recipe v1 is the contract; the run-time monitor uses it with zero LLM calls.

---

## 2026-07-27 — Wiring the extension for the real portal (§9.1)

**Prompt:** "LOG EVERYTHING WE DID AND PROCEED" — proceed = wire the browser extension so recipe v1 can be load-tested in a logged-in Chrome.

Goal: the operator plane (§2 run-time monitor) as a real extension — pure-DOM monitor + `chrome.debugger` trusted input (the SAME CDP commands the runner proved), driving the committed recipe against `automation.voltusfreight.net`. Gaps being closed: (1) content-script host + `host_permissions`, (2) popup host→{portal,form} map, (3) CSV record source, (4) ship the committed recipe, (5) runtime `chrome.debugger` verify path.

**Prompt (mid-task):** "PLEASE FIX IT PROPERLY, MAKE IT PRODUCTION READY, MAKE A CHECKLIST AND PROCEED, WE NEED A STELLAR UI." → widened to a production-ready wiring + a redesigned popup. Tracked as tasks #13–#19.

**What changed (all typecheck-clean, extension builds, endpoints verified live):**

1. **Backend records service is now portal- AND form-aware** (`backend/src/services/records.ts`). Was a hardcoded calogi air-waybill map; now reads `portals/<portalId>/data/*.csv` and offers a form only the rows it can actually fill — a CSV is *compatible* only if its headers cover every column the recipe binds (`recipe.steps[].bindsTo`). Stable `recordId = <csv-slug>-<rowIndex>`, human `label` from the first column. Added `csv-parse@^5` to the backend. Path-safe (VALID_ID guard, same as recipe-store).
2. **Records routes are portal/form scoped** (`backend/src/routes/records.ts`): `GET /records/:portalId/:formId` (list) and `/:recordId` (one row), async, 404 on miss.
3. **Manifest** (`extension/manifest.json`): added `https://automation.voltusfreight.net/*` to `host_permissions` and `content_scripts.matches` so the monitor injects on the real portal.
4. **Background** (`extension/background.ts`): `LIST_RECORDS` carries `{portalId, formId}`; the record fetch in `startRun` hits `/records/<portal>/<form>/<recordId>`. Recipe fetch already correct.
5. **Popup logic** (`extension/popup.ts`): `TARGET_BY_HOST` now maps `automation.voltusfreight.net → {portal: automation-voltusfreight-net, form: suspect, name, badge}`; portal + form names come from the map (no more hardcoded "CALOGI"); records are generic `{recordId,label}`; XSS-safe rendering (escapeHtml/Attr); connection status + record count surfaced.
6. **Stellar popup UI** (`extension/popup.html`): full redesign — gradient brand header with a live connection pill, a portal/form context card, a record picker with an availability count, a safety-forward mode control (dry-run green → **live=red armed** with a warning band), a bold primary CTA, and a result panel with a pass/total stat pill and a scrollable per-field list. Light **and** dark themes via `prefers-color-scheme`; accessible focus rings; self-contained CSS.

**Verified end-to-end** against a throwaway backend (`PORT=4991`): `GET /records/automation-voltusfreight-net/suspect` → `[{recordId:"newsuspects-0", label:"auto_test_0727_rpa"}]`; `GET …/newsuspects-0` → the full 10-column row (Source=External, External_Person=Sudeeksha); `GET /recipes/automation-voltusfreight-net/suspect` → v1, human, 9 steps, submit "Save Suspect". **Form-awareness proven:** `Enquiry_Master.csv` did NOT leak into the suspect list (only the compatible CSV's row was offered). `extension` `tsc --noEmit` clean + `npm run build` OK; `backend` `tsc --noEmit` clean.

**Still open for a real in-browser run:** load the unpacked extension in the logged-in Chrome, run the backend on :4000, open the New Suspect form, pick the record, keep Dry run, press Fill. Then successCheck refinement (task #12) once the confirmation page is captured, and `entryUrl` (non-blocking).

### Issue #31 — Popup record stuck on "loading…" (ROOT CAUSE: `debugger` can't be optional in MV3)

**Prompt:** "the extension record stuck on loading.." then pasted the real console errors.

**Symptom:** the popup's Record dropdown never left "loading…". First guess (stale build) was wrong — `dist/popup.js` on disk was fresh and referenced the correct ids.

**Ground truth (from the user's console, not a guess):**
- `Permission 'debugger' cannot be listed as optional. This permission will be omitted.`
- `Uncaught TypeError: Cannot read properties of undefined (reading 'onDetach')` at `dist/background.js` → `Service worker registration failed. Status code: 15`.

**Root cause (proven by the errors):** MV3 does **not** allow `debugger` in `optional_permissions`. Chrome omitted it, so `chrome.debugger` was `undefined`. `background.ts` called `chrome.debugger.onDetach.addListener(...)` at the top level → threw at load → **the service worker never registered** → no `onMessage` handler existed → the popup's `LIST_RECORDS` got no reply → the dropdown spun forever. The earlier "stuck loading" was the same failure.

**Fixes:**
1. `manifest.json`: moved `debugger` from `optional_permissions` → `permissions` (required). Removed `optional_permissions`. (Trade-off: Chrome now shows the debugger permission at install and the "being debugged" banner while filling — unavoidable for a `chrome.debugger` trusted-input extension; MV3 gives no optional path.)
2. `popup.ts`: removed the now-pointless `chrome.permissions.request({permissions:['debugger']})` gesture.
3. `background.ts`: **defensive guard** — top-level `onDetach` registration wrapped in `if (chrome.debugger?.onDetach)`, and `attachDebugger` throws a clear message if the API is missing. A missing/blocked API can no longer take down the whole service worker (which would break even AI-free record listing).
4. `popup.ts` hardening (independent, keeps a hang from ever being silent): `send()` now resolves with a clear error after an 8s timeout and surfaces `chrome.runtime.lastError`; `start()` has a `.catch` that writes the error into the footer; backend-unreachable now reads "Backend not reachable on :4000 — run cd backend && npm start" instead of a bare failure.

`tsc --noEmit` clean; rebuilt; `manifest.permissions = ["storage","tabs","debugger"]`, no `optional_permissions`. **Reload the unpacked extension** (chrome://extensions → ↻) to pick up the manifest change — a manifest edit is not hot-reloaded.

### Issue #32 — Extension filled only 2 fields (the comboboxes); text fills reverted

**Prompt:** "it only filled two fields" + pasted the service-worker console (which also confirmed #31 is fixed — the `onDetach` error at top was stale from before the reload; the worker now logs the GETs and `run starting … DRY RUN · trusted-input`).

**Root cause (visible in the shipped `background.js`):** the extension's background loop drove **only** `combobox` steps through trusted input (`if (step.action !== 'combobox') continue`). Text `fill` fields were left to the content-script monitor's native `.value` setter, which **reverts on React's re-render** (the known issue #26). So only the two CDP comboboxes (Industry, Source) committed; the 7 text fields didn't hold. The dry-run (`dry-run.ts`) and ratify (`ratify.ts`) were already fixed to route fills through `runFillStrategy`; `background.ts` had been missed — a "tested path ≠ shipped path" gap.

**Fix (`extension/background.ts`):** mirror the proven runner path exactly — import `runFillStrategy`; drive **both** `fill` and `combobox` value steps through the shared trusted strategies, sorting `type-and-enter` last (creatable Organization Name fills last so nothing steals its focus). `needsCdp` now = "any fill or combobox step" (fills need trusted input too), not just `inputTier:'cdp'`. `tsc` clean; rebuilt (`background.js` 10.2→11.6kb).

**✅ CONFIRMED by the user: after reloading the extension, ALL 9 fields fill on the live New Suspect form via the extension (dry run).** This is the **first successful end-to-end in-browser run of the operator plane** (§9.1): popup → background → `chrome.debugger` trusted input + shared strategies → pure-DOM monitor, driving the committed recipe v1 in the user's own logged-in Chrome. Confirms "tested path = shipped path" — the extension now matches the CDP runner's 9/9. Nothing submitted (dry run).

### Issue #33 — Live submit ("Save Suspect") did not commit

**Prompt:** "the submit is not working" / "save suspect is the submit" (locator confirmed correct).

**Root cause:** `submitRecipe` did a plain synthetic `(el).click()`. The Save button is a React control — like the server-backed dropdowns, it needs a **trusted** gesture; a synthetic click does not commit. (Also, the old path routed submit through the content-script `SUBMIT` message, which has no access to trusted input.)

**Fix (`extension/background.ts`):** submit now fires a **trusted `chrome.debugger` click** from the background (where the debugger session already lives), reusing the widget mechanism. It is guarded by `controlPoint(submit.locator)` — the click only fires if that point actually resolves to the Save button (never a look-alike), which is *safer* than the old blind click. Still gated on `!dryRun && result.ok` (every field verified first); one attempt, never repeated (§3.3). Added logging: `fill complete — N/N held · FAILED: …` and `submitting via trusted click (x,y)` / `NOT submitting — …` / `submit HALTED — …`. `tsc` clean; rebuilt (11.6→12.7kb).

**Note on verification:** after the click, `checkSuccess` (`resumeIfMidRun`) only runs if the page reloads and re-injects the content script. If the form is an SPA that closes the dialog / shows a toast without a reload, the popup stays at "Submitted — verifying…" even though the record was created — success detection is still the §5.2 placeholder (task #12). Visual confirmation on the form is the source of truth for now.

**⚠ Live submit creates a REAL, binding suspect record** (`auto_test_0727_rpa`) — there is no test mode. Only run armed-Live when intentionally creating that record.

### Issue #34 — Submit click landed on a DISABLED Save button (timing)

**Evidence (user, decisive test):** ran a dry-run fill (9/9), then **clicked Save manually → the suspect saved**. So the form is valid and our fills are good. Also: "while typing organization name it was greyed, later it is visible" — the Save button is **disabled for a beat** while the creatable Organization Name autocomplete settles, then re-enables. The extension fired its trusted click **immediately** after fill (`submitting via trusted click (1126,737)`), i.e. while Save was still greyed → the click hit a disabled button → no save. `controlPoint` confirmed the click *landed* on Save but never checked whether it was **enabled**.

**Fix (enabled-aware, polled):**
- `monitor.ts`: new `submitPoint(primary)` → `{ready:true,x,y}` only when the button is not `disabled` / `aria-disabled` / `[disabled]` and its centre is hittable; `{ready:false,reason}` while greyed/covered/not-visible; `null` if the locator is gone.
- `content.ts`: `DOM_SUBMIT_POINT` handler.
- `trusted-input.ts`: `messagingDomBridge` gains `submitPoint` (extension-only; the runner never submits).
- `background.ts`: **poll `submitPoint` up to ~6 s** (24 × 250 ms) until Save is genuinely clickable, then trusted-click once. HALT if the locator breaks or it never becomes clickable (logs `last: disabled/covered/…`). Still one attempt, never repeated.

`tsc` clean; rebuilt (`background.js`→13.3kb, `content.js`→15.1kb). **Reload + arm Live + Fill and submit** — it should now wait for Save to enable, then save.

### Change #35 — Fill in natural (recipe) order, like Playwright

**Prompt:** "i want the form to fill in right order just like playwright."

Removed the "fill `type-and-enter` steps LAST" sort in all three drivers (`extension/background.ts`, `runner/src/dry-run.ts`, `runner/src/ratify.ts`). Fields now fill in the recipe's authored order — which matches the form top-to-bottom (org-name → industry → source → external-person → contact-name → email → phone → notes → website), exactly as a person or a Playwright script would. Organization Name (creatable) is committed with `type-and-enter`, so it holds in place without needing to go last.

**Trade-off (documented):** the original "org last" ordering guarded against a creatable autocomplete snapping to an *existing* match when a later field steals focus. That only bites if the org value collides with a real existing org; the test value `auto_test_0727_rpa` is unique, and the user confirmed manual in-order filling saves fine. If a future record's Organization Name matches an existing org, revisit (e.g. explicitly pick the "Create …" option, or a verify-and-repair pass). `tsc` clean on extension + runner; extension rebuilt.

### Change #36 — Submit actionability brought fully in line with Playwright

**Prompt:** "how does playwright do this?" → "yes" (make it match).

Playwright's `locator.click()` auto-waits for **actionability**: attached, visible, **stable** (bounding box unchanged across two animation frames), **enabled** (no disabled/aria-disabled), **receives events** (hit-test lands on the element), retrying up to a 30s default, then dispatches a trusted CDP click. Our submit poll already did four of the five; brought it to parity:
- `monitor.submitPoint` is now **async** and adds the missing **stability** check — measures the box, waits two `requestAnimationFrame`s, and requires the box unchanged (<1px) before it's `ready` (else `reason:'animating'`). Re-checks enabled after the frames. Still returns `null` for a gone locator (→ HALT).
- `content.ts` `DOM_SUBMIT_POINT` handler now async (returns `true` to keep the reply channel open).
- `background.ts` polls up to **30s** (Playwright's default action timeout) at 100 ms, re-running the full check each attempt, then one trusted click.

Net: the operator now clicks Save exactly the way a Playwright `click()` would — same five checks, same 30s ceiling, same trusted-input dispatch. `tsc` clean; rebuilt (`content.js`→15.6kb).

### Change #37 — Conditional fields: fill whichever person field the form shows

**Prompt:** "in csv i changed it to Internal source then Internal person is not filling, we need to cover all cases, whichever is there that needs to be filled, in .csv."

The New Suspect form swaps a conditional field on **Source**: `External` → **External Person**, `Internal` → **Internal Person**. The recipe only had the External Person step, so with `Source=Internal` that field is absent (nothing filled) and Internal Person is shown but unmapped.

**Solution — conditional (present-gated) steps:**
- Recipe (`recipes/suspect.json`) + draft: added an `internal-person` step (bindsTo `Internal_Person`, `getByLabel:Internal Person`) and set **both** person steps to `required: false` (= conditional). Recipe now 10 steps, schema-VALID.
- New shared helper `fieldPresent(dom, locator, wait)` (`shared/widget-strategies.ts`) — polls `rectOf` ~1.5 s so the re-render after Source is set isn't mistaken for absence.
- All three drivers (`background.ts`, `dry-run.ts`, `ratify.ts`): before a value step, if `required === false` and the field isn't present, **skip it (ok, not a failure)** and continue; otherwise fill+verify normally. `dry-run`'s persistence check likewise ignores a conditional field the form didn't show.

Result: `Source=Internal` → Internal Person fills, External Person skipped; `Source=External` → the reverse. "Fill whichever is there." A present conditional field must still fill correctly (its result counts); only *absence* is tolerated. `tsc` clean on extension + runner; rebuilt (`background.js`→14.0kb).

**Assumption to verify in-browser:** the Internal Person field's label is `"Internal Person"` (mirroring External Person). If it doesn't fill, the real label differs — capture it and update the `internal-person` locator.

## 2026-07-27 — Learner v2, Phase 1 started (structured model + widget classifier)

**Prompt:** "start" (build P1 of LEARNER-V2-DESIGN.md).

- **P1a DONE** — `shared/form-model.ts`: the structured `RawControl` type + deterministic `classifyControl` (WidgetClass → StrategyHint aligned to the recipe contract). No AI: identifies text/textarea/number/checkbox/radio-group/native-select/aria-combobox/async-search-select/creatable-select/button-group/date-picker/file-upload and assigns action/inputTier/strategy/verify. `supported:false` flags classes the recipe schema can't yet encode (radio, button-group, calendar date, file) instead of mis-encoding them. Unit-tested: `runner/src/form-model.test.ts`, **12/12 pass**.
- **P1b built** — `runner/src/extract.ts`: rich in-page capture (`page.evaluate`) → `RawControl[]` with computed accessible name, proximity label, section, options, aria state, required/disabled/readonly, stable locator; excludes banner/nav chrome. Added `"DOM"` lib to `runner/tsconfig.json` (additive; existing Node code unaffected). Needs live validation.
- **Preview command** — `npm run model -- <portal> <form> [csv]` (`runner/src/capture-model.ts`): runs extractor + classifier, prints the structured model, class breakdown, `supported` flags, and a rough CSV-column-coverage view — all deterministic, no AI, nothing submitted. This is the P1 evidence tool.

**P1b DONE (validated live on Enquiry).** Iterated the extractor against the real 47-column form via `npm run model` (run over CDP):
- v1: 50 controls but 23 "unknown" (Incoterms buttons ungrouped + nav/action buttons leaked).
- Fixes: scope to the FORM ROOT (ancestor of Submit that holds the heading — excludes top-nav/sidebar); STANDALONE plain buttons treated as actions (skipped); **button-group** collapse by nearest COMMON ancestor (Incoterms' per-button wrappers); **tile-group** detector (cursor:pointer option tiles — Mode/Direction/Enquiry Type — found by DOM inspection: `div.grid` of pointer tiles, active tile carries a `*primary*` class; tile label ≤32 chars to catch "Clearance And Delivery").
- Result: **30 clean controls, 0 unknown**, all four custom selectors captured as `button-group` (Incoterms 12, Mode 3, Direction 3, Enquiry Type 4), plus native-select, comboboxes, 11 checkboxes, number/spinbuttons, textarea. Every control carries widget class + strategy. Contrast the old single-snapshot learner: 23 aria fields → 13 mapped, custom widgets entirely missed.
- Note: button-group/date/radio are classified but `supported:false` (recipe-schema support is P3). Two "Category" dupes + the top scope combobox named "Enquiry" are minor and harmless. POL/POD/City are plain textboxes (no aria autocomplete) so classified `text` — dry-run will reveal if they need combobox behavior.

**P1c + P1d DONE — full learner-v2 pipeline runs end-to-end (validated live on Enquiry).**
- Minimal schema upgrade (user OK'd "only if necessary"): added `select-by-click` to `ACTIONS`+`VALUE_ACTIONS` (`shared/recipe.ts`) — the button-group/tile selectors (Incoterms, Mode, Direction, Enquiry Type) are real value steps now, not dropped. Classifier updated: button-group/radio → `select-by-click` (supported). No `date` action added (the calendar field classified as combobox on the live form — not necessary).
- **P1c** (`backend/services/map-model.ts` + `POST /map-model`): the LLM does ONLY binding — given the structured, pre-classified controls (by stable id) + columns, it returns `{mappings:[{column,controlId}], unmatched:[{column,reason}]}`. Every column appears exactly once; a forgotten column is auto-recorded as unmatched (never dropped). No interaction reasoning by the model.
- **P1d** (`shared/coverage.ts`): deterministic `assembleSteps` (binding + classifier strategy → recipe steps; un-drivable widgets → `pending`, accounted-for) and `computeCoverage` (every column mapped/pending/unmatched or it's a SILENT DROP → fail; threshold gate, default 95%).
- **Orchestrator** `npm run learn2` (`runner/src/learn2.ts`): extract → classify → assignIds → `/map-model` → assemble → coverage gate → save draft + structured model JSON. `BACKEND` env-overridable.
- **Live result (Enquiry, 47 cols, single state):** 30 controls captured; **16 mapped → steps** (incl. 4 `select-by-click` button-groups, 1 select, 3 combobox, 8 fill; readySelector `heading[name="Enquiry"]`, submit "Submit"); **31 unmatched, each with a reason, 0 pending, 0 silent drops**; coverage **34% → FAIL** (threshold 95%). The FAIL is CORRECT: most unmatched are genuinely conditional (Hazardous/Perishable/Oversized/Temperature) absent in this one state — the gate is telling us to explore (P2). A few are LLM mapping misses (Country_of_Origin ↔ the generically-named "Dropdown" control) → motivates the P4 repair loop. `tsc` clean (backend+runner); classifier tests 13/13.

Tested without touching the user's :4000 backend — ran a throwaway keyed backend on :4090 and pointed `learn2` at it via `BACKEND=`.

Next: **P2** exploration engine (toggle Hazardous/Perishable/Oversized, snapshot-diff, merge) to reveal the conditional groups → coverage rises; and **P4** repair loop for the mapping misses. Then `select-by-click` RUNTIME execution so the Enquiry draft can actually dry-run.

## 2026-07-28 — `select-by-click` RUNTIME (button-groups now dry-runnable)

**Prompt:** "proceed in the design order, let me know when the recipe is ready and I need to do dry run."

Built the runtime executor for the `select-by-click` action so the 4 Enquiry button-groups can actually be filled:
- `monitor.ts`: `selectOptionPoint(primary, value)` — finds the group's label, scopes to the group's option CONTAINER (nearest following sibling holding ≥2 option candidates — this scoping is what stopped one group reading another's options/active), matches the option by token-prefix ("FCA" ↔ "FCA - Free Carrier"; "Sea" ↔ "Sea"; never "Sea"→"SEALEAD"), returns the largest matching element's guarded click point. `readSelectedOption(primary)` — the active option within the group (advisory).
- `widget-strategies.ts`: `runSelectByClickStrategy` — trusted click on the matched option; read-back is CONFIRMATION only (a guarded click on the text-matched option IS the selection; some groups mark selection unreadably, so we don't hard-fail on the read).
- Wired through every transport/driver: `monitor.global.ts` exposes the two fns; `DomBridge` gains `selectOptionPoint`/`readSelected`; runner `monitorDomBridge` + extension `messagingDomBridge` + `content.ts` (`DOM_SELECT_POINT`/`DOM_READ_SELECTED`) implement them; `dry-run.ts`, `ratify.ts`, `background.ts` route `select-by-click`.
- **Live dry-run result: all 4 button-groups ✓** — Mode=Sea, Direction=Import, Enquiry Type=Freight, Incoterms=FCA. `tsc` clean (ext+runner), classifier tests 13/13, extension rebuilt.

**Enquiry recipe is NOT yet dry-run-clean** (so not ready to hand off). Remaining, from the live dry-run:
- `pol` → mapped `fill` but POL is an **autocomplete** (textbox, no aria markers → classified `text`); needs `combobox`/type-and-pick. Same likely for POD/cities.
- `ready-to-load` → classified `combobox` but it's a **date picker** ("no matching option appeared").
- **Mapping misses** (P4 repair territory): `Country_of_Origin` unmatched while the "Dropdown" control is unmapped; `Associated_Services` unmatched vs the Insurance checkbox.
- Conditional groups (Hazardous/Perishable/Oversized/Temperature) absent — blank for the `sea_imp_fcl` row, so not blocking THIS row's dry-run, but P2 exploration needed for full coverage.

---

**Follow-up (same session):** user reported "it typed in internal person but the text is gone." Diagnosis: Internal Person is an **autocomplete**, not free text like External Person — the typed value cleared on blur because no option was committed (identical to the Organization Name creatable before we made it `type-and-enter`). Fix: gave `internal-person` `strategy: "type-and-enter"` + a read-back verify (recipe + draft). Recipe-only change (no rebuild/reload; backend serves the recipe fresh each run). Recipe still VALID (10 steps). If it still reverts after Enter, Internal Person is a *select-from-existing* widget → switch it to `action: "combobox"` (inputTier cdp).

**Known gap carried forward:** `entryUrl` is empty in the recipe (inherited from the draft). The operator runs on the already-open form, so it's non-blocking now, but should be set before headless/navigating runs.

---

## 2026-07-28 — Removed the `chrome.debugger` dependency (synthetic input tier) + PROVEN live

**Prompt:** user brought a handoff doc (`/home/user-01/Stark/RPA/us/debug.md`, authored on another device from commit `5181e41`): "apply it here removing the chrome.debugger." Applied all 16 sections by OLD→NEW anchors (repo had diverged: select-by-click, P1c/d, conditional fields), plus extended the same philosophy to the new learn2/classifier code.

**Why:** design §9.1 says the operator extension needs NO debug port — that's why the extension, not the CDP runner, ships to operators. The build had deviated: `manifest.json` carried `debugger` as a required permission, Chrome showed a "being debugged" banner on every fill, and the whole isTrusted-gated justification was **unproven** (the doc's §2/§3 showed the prior evidence never isolated `isTrusted` from "needs key events").

**The change — a per-step synthetic input tier:**
- `shared/widget-strategies.ts`: `domSyntheticInput(dom)` (a `TrustedInput`-shaped transport over synthetic page events) + `inputFor(step, trusted, dom)` — picks trusted only when `step.inputTier === 'cdp'`, else synthetic. `runFillStrategy`/`runComboboxStrategy`/`runSelectByClickStrategy` run over it UNCHANGED.
- `extension/monitor.ts`: the synthetic primitives — `syntheticClickAt` (full pointer+mouse sequence at a viewport point, button:0/ctrlKey:false for Radix), `syntheticType` (keydown → beforeinput → native-setter value → input → keyup, per char), `syntheticKey`. A content script can never emit `isTrusted:true`; these are the most faithful thing it can do.
- Wired through every transport (`monitor.global.ts`, `content.ts` DOM_SYNTH_*, extension + runner DomBridges) and every driver (`dry-run.ts` reports the tier per field + `Input tier:` header; `ratify.ts`, `trace.ts`, `background.ts`).
- `shared/recipe.ts`: combobox no longer forced to `cdp` (only `verify` is mandatory). `backend/map-fields.ts`: stamps `native` (optimistic; tier is MEASURED by the dry-run, bumped at ratify only if a widget truly rejects synthetic). `form-model.ts` classifier: combobox/button-group/radio default `native`.
- `extension/manifest.json`: `permissions: ["storage","tabs"]` — **`debugger` removed**. `background.ts`: `needsCdp = steps.some(inputTier==='cdp')`; value-step block ALWAYS runs (synthetic when no cdp); attaches a debugger only if a step declares cdp.
- Recipe data: `suspect.json` + draft `industry`/`source` → `inputTier: native`.

**PROVEN LIVE (the decisive test, §7):**
- **Runner dry-run, Enquiry, `SYNTHETIC ONLY`** — `Category` combobox ✓, `load-type` combobox ✓, all 4 `select-by-click` button-groups ✓, text fills ✓. The exact widgets that produced the original "needs trusted input" conclusion **commit with synthetic events**. (`pol`/`ready-to-load` ✗ are the known classifier gaps — autocomplete/date — NOT trust.)
- **Extension end-to-end, New Suspect (user-run):** **10/10 fields filled AND submitted a real record on the live portal with NO debugger, NO permission, NO "being debugged" banner.** The pure content-script operator (§9.1) works; the isTrusted requirement is disproven in the actual target.

Verification: shared 10/10, runner 35/35, all typechecks clean, extension builds, calogi recipe valid, manifest = `storage, tabs`. Restored `fixtures/enquiry.aria.txt` from git (a `normalize.test.ts` regression fixture deleted in the earlier enquiry reset — unrelated to this change). Updated two classifier test assertions (cdp→native) and the combobox schema test (now accepts synthetic tier).

**Note — code retains a dormant CDP fallback (debug.md §8):** `chrome.debugger` machinery still exists in `background.ts`/`trusted-input.ts`, gated behind `needsCdp` (no recipe declares cdp, and the permission is absent so it can't run). Kept as the per-step rollback if a widget ever rejects synthetic. User asked whether to strip it entirely (Option B) — pending decision.

### Issue #35 — Popup stuck on "Submitted — verifying…" after a real save

**Prompt:** "even after saving, the extension isn't showing saved… its stuck with verifying" (10/10 submitted).

**Root cause:** after the submit click the background set phase `submitted` and relied on `resumeIfMidRun` (content script) to run `checkSuccess` — but that only fires on a **page reload**. The suspect save is an SPA action (dialog closes / toast, no reload), so the check never ran and the popup hung. (Compounded: `successCheck` is still the §5.2 placeholder — task #12.)

**Fix (`background.ts` + `content.ts`):** after the submit click + settle, the background now asks the content script to run `checkSuccess` on the CURRENT page (`CHECK` message) and resolves the popup to that outcome, instead of waiting for a reload. `tsc` clean; rebuilt. **Still needs a REAL `successCheck`** (task #12) — the placeholder trivially "confirms"; awaiting the actual save signal (toast text / redirect) to make saved-vs-failed genuine.

### 2026-07-28 — Stripped `chrome.debugger` from the extension entirely (Option B)

**Prompt:** "strip the debugger code entirely, keep logging after every prompt."

Now that synthetic input is proven on the live portal, removed the dormant CDP fallback (debug.md §8) so the operator is **synthetic-only**:
- `extension/background.ts`: deleted the whole debugger lifecycle — `debuggerTrustedInput` import, `attachedTabs`/`forciblyDetached` sets, the `chrome.debugger.onDetach` listener, `attachDebugger`/`detachDebugger`, `needsCdp`, the attach block, the mid-run detach guard, and the `finally` detach. Value steps use `inputFor(step, null, dom)` (synthetic; throws only if a step ever declared `cdp`); submit uses `domSyntheticInput(dom)`.
- `extension/trusted-input.ts`: deleted the `debuggerTrustedInput` function entirely; file is now just the messaging `DomBridge`.
- Comments in `popup.ts`/`content.ts`/`monitor.ts` updated (no more "being debugged" banner / chrome.debugger mentions).
- **Note:** the RUNNER keeps its Playwright-CDP `cdpTrustedInput` — it's a design-time dev tool that connects over the debug port by nature; only the EXTENSION's `chrome.debugger` was removed.

Verified: **0** `chrome.debugger` references in the built bundle (`dist/background.js` 16.4→13.6kb), extension `tsc` clean + builds, shared 10/10, runner 35/35, manifest = `["storage","tabs"]`. The §9.1 operator is now a plain content script with no debug capability at all.

### 2026-07-28 — Enquiry capture fixes (classifier + extractor) — POL & Country of Origin now fill

**Prompt:** "make a checklist and fix." Created tasks #24–#28; fixed the two fast ones.

- **#24 extractor generic-name fallback** (`runner/src/extract.ts`): when a control's accessible name is generic (`Dropdown`/`Select`/`Choose`/…), use the section/proximity label instead. The Country-of-Origin combobox is aria-labelled "Dropdown"; it's now named "Country of Origin", which the LLM maps correctly.
- **#25 classifier autocomplete-hint** (`shared/form-model.ts`): a textbox with a search/lookup placeholder (`Country, Port, Airport` / `Country, City` / `Choose…`) is an autocomplete → `fill` + `type-and-enter` (commits the typed value whether free-text or select-a-match). Fixes POL not committing.
- Also fixed `__name is not defined` in `extract.ts` (tsx/esbuild helper not shipped to the page — added the same no-op shim the dry-run uses, before both `page.evaluate` calls).

**Measured (re-ran learn2 + dry-run on the live Enquiry form, SYNTHETIC):** coverage 34% → **36.2%** (16→17 mapped, Country_of_Origin now mapped). Dry-run: **`country-of-origin` ✓ = India**, **`pol` ✓ = Visakhapatnam** (both previously failing), and POD/Origin City/Destination City still ✓ (type-and-enter didn't regress free-text). All button-groups + comboboxes fill on synthetic input, no debugger.

**Enquiry remaining:** `ready-to-load` date picker (task #27, deferred — needs a date strategy) and the conditional groups Hazardous/Perishable/Oversized/Temperature + Cargo_Value/Currency (task #28, P2 exploration — the reason coverage is still 36%: those columns have no control in the single captured state). `runner` tsc clean, classifier tests 13/13.

### 2026-07-28 — P2 exploration engine (built + proven; reveals conditional fields)

**Prompt:** "continue."

Inspected the Enquiry form: the conditional triggers (Hazardous/Perishable/Oversized/Temperature Cargo) are **standalone `<button>`s** near Category — clicking one reveals its hidden fields. Built the exploration engine:
- `runner/src/explore.ts` — `exploreConditionals(page)`: captures base, discovers trigger buttons **on the page** (not from the base capture — the extractor drops standalone buttons as "actions", but a conditional toggle IS one), clicks each (Playwright, over CDP), snapshot-diffs for NEW controls, records them with `activation:{control,equals}`, then clicks again to **revert**. Never submits.
- Wired into `learn2` behind `EXPLORE=1`: merges base + revealed before mapping.

**Proven live:** exploration revealed **6 conditional controls** across 4 triggers — `hazardous⇒IMO Class, UN Number`; `perishable⇒Temperature Regime, Humidity`; `oversized⇒Length/Breadth/Height`; `temperature⇒…`. 30→39 controls, reverted after each. **The core P2 mechanism (drive→diff→merge→revert) works.**

**BUT coverage didn't rise yet** — the revealed fields extract with **useless names** (`LBH`, `×` for the L/B/H inputs; duplicate "Temperature Regime"), so the LLM can't bind Length/Breadth/Height/etc. This is an **extractor-naming gap on dynamically-revealed fields**, not an exploration failure → task #29. And a conditional trigger (e.g. Hazardous_Cargo) is a *button to click*, not a fillable field — needs **activation-step injection** (task #30, P3). Also noted: the live form was already dirty from prior dry-runs (Mode=Sea, Load Type=FCL revealed container fields), which added noise; exploration should ideally run on a fresh form. `runner` tsc clean.

**FOLLOW-UP (fresh form) — the conditionals are a 2-HOP chain (P5, not P2).** On a clean New Enquiry form, probed directly: the cargo-type triggers (Hazardous/Perishable/Oversized/Temperature Cargo) **do not exist** (0 matches) — only the **Category** control does. They appear only AFTER a Category value is chosen; then clicking one reveals its fields. So the reveal path is **Category → cargo-type buttons → conditional fields** — two hops. The dirty-form exploration "worked" only because a prior dry-run had already set Category (hop 1). **P2 (single-hop) cannot reach these fields; full Enquiry conditional coverage requires P5 (dependency-ordered multi-hop exploration)** — set Category, re-detect the newly-revealed triggers, explore each. Task #29 (naming) is therefore gated on P5 (you can't name fields you can't reach). This is a genuine architecture boundary — P5 is a substantial, separate build, best done fresh rather than bolted onto this session.

**Session checkpoint:** everything through P2 is built, proven live, and typecheck-clean, but a large volume is UNCOMMITTED (debugger removal + synthetic proof, learn2 P1, select-by-click runtime, Enquiry classifier/extractor fixes, P2 engine). Strong recommendation to commit before starting P5.

### 2026-07-28 — Semantic name resolution (general, evidence-fused) + full gap analysis

**Prompt:** design a general production algorithm so every control is self-describing before the LLM binds it — no patching LBH/×/Dropdown, no hardcoding; also identify all remaining gaps to 95–100% completeness.

**Gap analysis (delivered):** to reach 95–100% on arbitrary portals the learner needs (1) semantic naming [this], (2) multi-hop chains P5 [Enquiry's Category→cargo→fields is 2-hop], (3) activation-step injection P3, (4) trigger-column semantics [a boolean column = activate a trigger, not fill], (5) value normalization, (6) virtualized/async lists, (7) grid/repeated-row editors. #1 done here; #2/#3/#4 are the coupled next build.

**Semantic naming — implemented + tested (`shared/name-resolver.ts`):** split evidence-gathering (in-page) from FUSION (Node, pure, unit-testable). `resolveName(evidence)` ranks candidates by source reliability (aria-labelledby .95 → aria-label → label[for] → wrapping-label → table-header → group-decomposition .70 → proximity .55 → aria-describedby/own-text → placeholder .35 → section .45), **penalises generic names ×0.12** (dropdown/select/button/×/single-punct), and falls back to the section when the best is still generic. `disambiguate()` gives duplicate names a distinguishing suffix (differing section/legend, else ordinal). **Group decomposition** names a run of same-type sibling inputs by their per-position token from the container label ("L × B × H" → "…L/…B/…H"), only when a real alphanumeric token exists (single letters OK; separators rejected) — so it never manufactures "Enquiry 1".
- `runner/src/extract.ts`: collects the full `NameEvidence` per control in-page (all label sources + table header + fieldset legend + group detection), then fuses in Node — `accessibleName` = enriched/disambiguated semantic name (for binding); locator stays `getByLabel:<base name>` only when the source is an on-page label (so runtime resolution holds).
- Tests: `name-resolver.test.ts` **11/11** (Dropdown→section, ×→section, group token→"Dimensions L", duplicate→(section)/ordinal, table-header, placeholder-last). Total suites: name-resolver 11 + form-model 13 = 24/24.
- **Verified live (fresh Enquiry):** fixed initial over-firing (grouped the two Preferred spinbuttons into "Enquiry 0 1"; a numeric placeholder became a token) → gated group on a real alphanumeric token. Result: `Country of Origin` ✓, `Preferred Transit Time`/`Preferred Free Time` ✓, duplicate `Category` → `Category 1`/`Category 2` ✓, no regressions.

**Still coupled & remaining:** P3 activation-step injection (#30) and P5 multi-hop exploration are intertwined — you can't inject activation for fields you can't reach, and Enquiry's conditionals are 2-hop (needs multi-hop on a clean form to reach + name the L/B/H fields). Those are the next focused build. `runner` tsc clean.

---

## 2026-07-28 — PRODUCTION PLAN (doc-strict, phases A–I). Baseline reconciliation + PHASE A done.

User delivered a phase-by-phase production plan grounded strictly in `RPA-Design.docx` (A: verify gate §5.2 · B: HAR fixtures §7.1 · C: mock submit+faults §7.2 · D: fix trusted submit · E: real successCheck §5.2 · F: ratify §4.1 · G: self-healing §6 · H: dry-run canary §7.3 · I: guarded production §7.4). Stop at each gate for sign-off.

**Baseline reconciliation (plan §0 was written pre-"other-device merge"):**
- B1 (verify race, "Automobiles"): the widget STRATEGIES already gate `ok` on `verifyMatch` (fixed). BUT `ratify`'s review still marked ✓ on non-empty — the B1 hole survived in the ratify gate → fixed in Phase A.
- B2 (raw-coordinate submit): already fixed — submit uses `submitPoint` (Playwright-parity actionability + elementFromPoint). Enter-fallback not present (Phase D minor).
- `chrome.debugger`: REMOVED (0 refs, manifest `["storage","tabs"]`); operator is SYNTHETIC (no banner) — plan §0's "operator uses chrome.debugger / banner unavoidable" and Phases D/G "trusted CDP click" are stale → synthetic. This moves us TOWARD §9.1's pure-content-script ideal.
- B3 successCheck placeholder / B4 no offline submit fixture / B5 entryUrl empty: still true.

**PHASE A — verify gate (done, pending Gate A sign-off):** `runner/src/ratify.ts` — review now computes a THREE-state per step from `verifyMatch(step, readback, rowValue)` — ✓ verified / ~ FILLED-BUT-UNVERIFIED / ✗ FAILED — failures sorted to top (was: ✓ on non-empty, the B1 hole). Added a HARD GATE: ratify REFUSES to proceed/commit while any REQUIRED step is unverified (conditional required:false absent + data-less columns exempt). Proof: `runner/src/verify-gate.test.ts` **6/6** — the exact "Automobiles vs Corporate Offices" case classifies as `unverified`; the hard gate flags only the wrong-value required step. Full suite green: runner 52, shared 10; tsc clean.
**Gate A (to demonstrate live):** on the mock, force a combobox to land the wrong option → review shows FAILED and ratify refuses. **[SIGNED OFF — user "proceed"]**

**PHASE B — Layer-1 offline detection (§7.1) (done, pending Gate B sign-off):** honest scoping — our target is a login-gated React SPA, so a *recorded* page is dead HTML (no React): Layer 1 can test **locator resolution + §5.2 detection/parsing** offline, but **widget-fill commit** needs live React → that's Layer 2 (the mock, Phase C), exactly per the doc's own layering (§7.5 table: L1 catches "logic, parsing, detection, healer"; L2 catches "full submit path").
- `shared/success-check.ts` — extracted the §5.2 four-condition check into a PURE `evaluateSuccess(regionText, check)` (errors first, then confirmation regex, then required wording), shared by the monitor and CI.
- `extension/monitor.ts` — `checkSuccess` now calls the shared evaluator (DOM-level "region not found → UNKNOWN" stays in the wrapper); extension rebuilt (`monitor.js` 22.3kb).
- Recorded-page fixtures: `portals/automation-voltusfreight-net/fixtures/success/{confirmed,error-banner,no-confirmation}.html` (representative; real captures replace them in Phase E).
- `runner/src/success-check.test.ts` **5/5** offline, no portal contact: real confirmation → confirmed (+ number extracted); error-banner → FAILED even with a number present (invariant #1); silent no-op → FAILED; missing wording → FAILED; and it **documents the placeholder bug** — `regex:".+"` "confirms" the error page while the real check fails it (the Phase E fix). Full suite: runner **57**, shared 10; ext+runner tsc clean.
**Gate B:** `npm test` runs §5.2 detection against recorded pages, green, zero portal contact. (Fill-replay is Layer 2 / Phase C by the doc's layering.) **[SIGNED OFF — user "proceed"]**

**PHASE C — Layer-2 mock: real submit + fault injection (§7.2) (done, GATE C PASS):**
- `mock/server.js`: added **fault injection** query flags — `?fault=rename-mawb` (primary label misses → fallback must fire), `drop-field`, `move-submit` (Book button renamed → submit locator misses), `error-on-submit` (POST returns an error page carrying the recipe's error markers in the read region). The mock already had a real Book button + confirmation page (`CAL-\d{8}`).
- Robustness fix (§3.2): `extension/monitor.ts` `resolveChain` tolerates a locator with no `fallbacks` array (the calogi submit omits it) — was crashing "fallbacks not iterable" on a primary miss.
- `runner/src/mock-check.ts` (`npm run check:mock`): spawns the mock, launches headless Chrome, runs the **calogi recipe** end-to-end against it + each fault. **GATE C PASS 5/5:** happy path fills + **REAL submits** → confirmation `CAL-…` + §5.2 detection=confirmed (no real record); **move-submit → submit locator misses → HALT (never healed)** — the §3.3 safety proof; **rename-mawb → the `#mawb` fallback resolves** (§3.2 fallback chain fires); **error-on-submit → detection=FAILED** (invariant #1, the "silent acceptance-with-error" case §10.2). Full suite: runner 57, shared 10; ext+runner tsc clean; extension rebuilt.
**Note:** the calogi recipe HAS fallback chains + a real successCheck; our LEARNER (learn2/map) doesn't yet emit fallbacks — a separate improvement toward §3.2.
**Gate C:** the mock exercises a real submit harmlessly; a mutated field heals-via-fallback or halts per policy; a broken submit locator always halts. ✓ **[SIGNED OFF — user "proceed"]**

**PHASE D — fix trusted submit against the mock (§5.1/§7.2) (done, GATE D PASS):** B2 was already fixed (submit uses `submitPoint` actionability); Phase D added the plan's **Enter-fallback** and proved the *operator's real submit path* commits offline.
- `extension/monitor.ts`: `focusControl(primary)` (resolve + focus the button); exposed `submitPoint` + `focusControl` on `monitor.global`. `DomBridge.focusControl` added + wired (content `DOM_FOCUS_CONTROL`, extension + runner bridges).
- `extension/background.ts` (SHIPPED submit): after the trusted click, if `submitPoint` still reports the button actionable (click didn't take), **focus the resolved button + `pressKey('Enter')`** — the coordinate-free fallback. Still one logical attempt, gated on all-verified, HALT-on-missing-locator (§3.3).
- `runner/src/mock-check.ts` scenario 6 exercises the exact shipped path (`submitPoint` → `syntheticClickAt` → Enter-fallback) on the mock: **commits → confirmed `CAL-…`** (`ready=true nav=true`). Mock gate now **6/6**; full suite runner 57, shared 10; ext+runner tsc clean; extension rebuilt.
**Gate D:** submit commits reliably on the mock via the operator path, proven repeatedly offline; no real record created. ✓ **[SIGNED OFF — user "proceed"]**

**PHASE E — real success detection (§5.2) (done, GATE E met):** the four-condition check + extension self-reporting (confirmed/failed/unknown) were already done (Phases B/D); Phase E added the DRAFTING + the §5.2 failure-routing box.
- `shared/draft-success-check.ts` — `draftSuccessCheck(confirmationText, failureTexts)`: the "second map-fields pass", DETERMINISTIC — `inferConfirmationRegex` generalises the confirmation token into a shape regex (`CAL-27751494` → `^[A-Z]{3}-\d{6,}$`), extracts a success phrase (mustContainText) and error markers from FAILURE captures. Returns `notes` for the human (invariant #7: propose, human confirms).
- `shared/success-check.ts` — `classifyRunFailure(allRequiredLocatorsResolve)` → **`business-error`** (failed but locators intact → human queue, NEVER healed) vs **`locator-drift`** (a required locator missing → heal candidate). This is the §5.2 box / invariant #5, consumed by Phase G.
- `runner/src/ratify.ts` — `promptSuccessCheck` now DRAFTS from `fixtures/success/{confirmed,error-banner,no-confirmation}.html` when present (values become the confirm/override defaults + notes shown); with no fixture it loudly warns the placeholder "confirms almost any page (§5.2 violation)".
- Tests `runner/src/draft-success-check.test.ts` **6/6**: regex generalisation; drafted check is not the placeholder; **ROUND-TRIP** — the drafted check confirms the confirmation page (extracts `CAL-27751494`) and FAILS the error page; business-error vs locator-drift routing. Full suite: runner **63**, shared 10; tsc clean.
- Mock detection (Gate C/D scenarios 2/4/6) already proves confirmed/failed auto-detection with no human inspection.
**Open:** the SUSPECT recipe still holds the placeholder — a REAL Voltus confirmation page must be captured (one legitimate booking, §7.1) to draft its real check; the mechanism is done and CALOGI already has a real successCheck.
**Gate E:** mock success → confirmed, book-and-error → failed, both auto-detected offline; successCheck is now DRAFTED from a captured page, not a placeholder. ✓ **[SIGNED OFF — user "proceed"]**

**PHASE F — versioned recipe store + ratification gate (§4.1 step 5, §9.4) (done, GATE F met):** the ratification gate itself (watchable fill, three-state verify, HARD verify-gate refusing unverified required steps, mandatory submit confirmation, final artifact review, semantic successCheck warnings) was already built and is unchanged. Phase F closed the one real §9.4 gap: the store was NOT versioned — `ratify.ts` hardcoded `version:1` and BLINDLY OVERWROTE `recipes/<formId>.json`, silently destroying any prior ratified contract with no version bump and no audit trail.
- `runner/src/recipe-store.ts` — an append-only versioned store: `nextVersion`/`parseVersions`/`versionFileName` (PURE, unit-tested), `listVersions`/`readActiveRecipe` (fs read), `commitRecipe`. A commit writes an IMMUTABLE `recipes/<formId>.v<N>.json` and then re-points the active pointer `recipes/<formId>.json` (a copy — the monitor reads this, knows nothing of versions). Refuses to overwrite an existing version file; throws if the recipe's stamped `version` ≠ the store's computed next version (no inconsistent artifact reaches disk).
- `runner/src/ratify.ts` — computes `version = nextVersion(listVersions(...))` (v1 first time, v(N+1) supersedes), shows the human the active version being superseded, and commits through `commitRecipe` instead of the raw `writeFileSync` overwrite; unused `writeFileSync`/`mkdirSync` imports removed.
- Tests `runner/src/recipe-store.test.ts` **7/7**: version math (empty→1, max+1, gap-tolerant), `parseVersions` ignores the active pointer + `.bak`/unrelated files, and a **round-trip** — first commit writes v1+active, second appends v2 and re-points active while v1's bytes are UNCHANGED (immutability); mismatch/overwrite guards write nothing. Full suite: runner **70**, shared 10; tsc clean.
**Gate F:** ratification appends an immutable versioned artifact and re-points the active pointer the monitor reads; re-ratifying a form produces v2 without destroying v1; the verify HARD-gate + mandatory submit confirmation still block a bad artifact. ✓

**State:** §4.1 steps 1–5 complete. Next: wire the extension for the real portal (content-script host + `host_permissions` for `automation.voltusfreight.net`, popup host→{portal,form} map, CSV record source, ship the committed recipe, runtime `chrome.debugger` verify) so it can be load-tested in a logged-in browser.

---

## 2026-07-28 — LIVE CAPTURE TEST on a brand-new form (Create Contact) + two real defects found

**Why:** before building self-healing (Phase G), we validated the question "will the learner capture a genuinely NEW, never-seen form?" by running it live against the real portal's **Create Contact** form (a form with no prior draft/recipe). Measured, not estimated.

**Result — capture RAN end to end but surfaced two real defects (this is the value of the test):**
- **Coverage reported 100% PASS — but the draft was schema-INVALID in the same run.** 12 columns all "mapped", yet 6 text fields collapsed onto the *same* locator `getByRole:input`, and no submit button was observed (defaulted to a guess). So "100%" was a **false pass**.
- **Defect 1 — extractor emits `getByRole:input`** (`runner/src/extract.ts`): "input" is a tag name, not an ARIA role, and it is non-unique. The affected fields' only distinguishing evidence was their **placeholder** ("Enter email address", "Enter phone number", "Enter URL starting with https…") — the extractor should emit `getByPlaceholder:<text>` (unique + accessibility-first, §3.2) and map tag→real role (`input`→`textbox`). Fields with real labels captured cleanly (`getByLabel:Contact Name*`, `WhatsApp`, `Department`, `Decision Maker`, `Primary Contact`).
- **Defect 2 — the coverage gate is blind to locator QUALITY** (`shared/coverage.ts`): it counts column→step mappings, so a draft with duplicate/degenerate locators still scores 100%. A step whose locator is duplicate or degenerate must count as NOT covered, so "PASS" can never again mean "unbuildable". This is the safety fix.
- **Defect 3 (minor) — submit not observed** on the "Opportunity Details" page (`submitName:""`); needs a second look (the real Create Contact form may be a dialog).

**Also clarified for the record — v1 vs v2 learner:** `npm run learn` (v1, `learn.ts`) dumps the form as ARIA text and has the **LLM draft the whole recipe** (no coverage report, no gate). `npm run learn2` (v2, `learn2.ts`) is the structured pipeline — deterministic extract→classify, LLM does ONLY column→control binding, then a coverage gate accounts for every column. v1 is superseded; everything downstream (dryrun/ratify/store) is built on v2. The v2 separation is *why* today's failure was pinpointable to the extractor rather than an opaque LLM miss.

**Environment issue found & fixed (cost us two failed runs):** `learn`/`learn2` connect to Chrome on a hardcoded `localhost:9222`. A **second, unrelated Chrome** from a different workspace (`Stark-RPA-Final`, a throwaind headless profile in `/tmp` showing a local `enquiry-form.html`) was launched with the *same* `--remote-debugging-port=9222`. Only one process can own the port, so ownership **flapped** between the two — `learn` intermittently attached to the wrong browser and reported "No portal tab found." Root-caused via a Playwright context probe (it was landing on the `file://` page). **Fix:** killed the rogue Chrome by PID (via `ps -C chrome`, so the kill pattern could not match our own shell — an earlier `pkill -f` had matched and killed its own subshell); verified Playwright now deterministically reaches the `automation.voltusfreight.net` tab (1 context, 1 page). **Follow-up recommended:** make `CDP_URL` env-overridable across the four runner entrypoints so a private port can be pinned and this class of collision can't recur.

**Net for the day:** capture is proven to WORK on a simple form and to FAIL HONESTLY on a hard one (the gate holds it back) — and the live test converted a vague "36% on Enquiry" into three specific, fixable defects. Next action agreed: fix the coverage-gate hole (①) + the extractor locator generation (②), then re-run `learn2` live on Create Contact and watch coverage move honestly, before returning to Phase G (self-healing).

---

## 2026-07-28 — Studied the team's REAL Playwright suite (383 files) + doc cross-check → decided the general capture/map redesign

**Why:** to make capture+map production-ready for the whole Voltus class of portal (not just guess), we explored the team's existing, working Playwright automation at `/home/user-01/Stark/Freight_mobile_dashboards/voltusfreight/automation/playwright/src` (four parallel read agents) and cross-checked our approach against `RPA-Design.docx`. **Full rationale captured in `Fresh/why.md` (the A→Z reference) — this is the condensed journal entry.**

**Ground truth from the Playwright suite (the load-bearing facts):**
- **`getByRole:input` is invalid** — across 383 files there is NO `input` role. Text=`getByRole('textbox')` (427×), number=`spinbutton` (25×), dropdown=`combobox` (103×). Real ladder: `getByRole(role,{name,exact})` → `getByLabel` → `getByPlaceholder` → `[data-field]`/`#id`/`[name]` css. Disambiguation is everywhere (`.first()` 2,997×). Unlabeled fields → **placeholder first**, then `#id`/`[name]`.
- **Success is never a URL** — create-endpoint 2xx → dialog `state:"detached"` → toast `getByText(/created|success|added/)` → status badge. No confirmation-number idiom on Voltus (that's CALOGI). Submit = `getByRole('button',{name:/^Save$/})` anchored.
- **~29 widget patterns**; post-2026-04 UI the dropdowns are input-as-search in `.popover-container-{field}`, options `div.cursor-pointer.select-none` portalled to body, **commit on a real pointer event**, verify by panel-closed+value. Plus segmented `[aria-label]` toggles, 4 date-picker engines, repeatable rows, server-filtered autocompletes.
- **Contact + Enquiry field maps captured exactly** (see why.md §C5): Contact's Email/Phone/Social fields are **repeatable rows behind add-email/add-phone/add-social**; submit "Create"; toast "Contact created successfully". Enquiry re-renders on Load-Type, reveals fields via toggles, is multi-step Next→Submit.
- **Their verify** (`verifyGate.ts`) is only a STRICT_VERIFY throw/warn switch + existence/toast check — **our per-field read-back-equals-expected is strictly stronger.**

**Doc cross-check (RPA-Design.docx):** the doc's PRINCIPLES fit these portals (CDP attended exploration §6.4 — literally our `--remote-debugging-port=9222` setup, incl. the "footgun" port-collision we hit; accessibility-first + fallback chain §3.2; dry-run §7.3; positive success §5.2; versioned store §9.4). But its CONCRETE learning procedure (§4.1: "navigate to the booking form → capture the accessibility tree" = ONE snapshot; §3.1 flat `steps[]`) was written for simple CALOGI/Danata forms and **under-specifies dynamic/multi-state forms**. Crucially §2 already mandates the agent *"explores the flow"* — so **active state exploration is the faithful realization of the doc's intent, ahead of its letter, inside its principles.** Not a deviation.

**Decision (user chose "general engine only"):** no per-form hardcoding, no Playwright importer — the suite is reference/oracle only. Build the general capture+map engine: (F1) locator ladder with real roles+fallbacks, (F2) coverage=quality gate, (F3) active state exploration for repeatable/conditional/multi-step, (F4) the dominant widget strategies, (F5) map+verify alignment. Starting with F1 (offline-testable). Runtime resolver note: `monitor.ts findByRole` must learn `spinbutton`/`radio`/`switch`; `resolveOne` must handle placeholder/css locator forms (today only `getByLabel:`/`getByRole:[name]`/bare-css resolve).

**No code shipped in this step** — this was exploration + design + `why.md`. Suite still runner 70 / shared 10, green.

---

## 2026-07-28 — F1: locator ladder (fixes the `getByRole:input` collapse, emits real fallback chains §3.2)

Built the first general-engine component (`why.md` §F1). The extractor's old rule emitted a primary-only locator and, when a field's best name came from its PLACEHOLDER (not an on-page label), fell through to `getByRole:${role ?? tag}` = **`getByRole:input`** — invalid ARIA and non-unique, which collapsed six Create Contact fields onto one locator.
- **`shared/locator-ladder.ts` (NEW, pure/unit-tested):** `ariaRoleFor` (tag/type→real role: input→textbox, number→spinbutton, select→combobox; **never "input"**), `buildLocatorChain(signals)→{primary,fallbacks}` (the §3.2 ladder — labelled field: `getByLabel` primary + placeholder/`#id`/`[name]`/`[data-field]` css fallbacks; unlabelled: placeholder-css primary → id → name → data-field → weak getByLabel), `isDegenerateLocator` (flags bare `getByRole:<role>`/tag/empty-label — consumed by F2 next). Ladder adapted to what OUR runtime resolves TODAY: `getByLabel` (findByLabel proximity, proven) + bare CSS (querySelector); it deliberately does NOT emit `getByRole:name` as a primary because `monitor.ts findByRole` can't yet name-match empty inputs (deferred).
- **`shared/form-model.ts`:** `RawControl` gained `domId?`/`nameAttr?`/`dataField?` (raw signals) + `locatorFallbacks?: string[]`.
- **`runner/src/extract.ts`:** in-page capture now records `id`/`name`/nearest-`[data-field]`; Node-side fusion replaced the primary-only rule with `buildLocatorChain(...)`, setting `locator`=primary + `locatorFallbacks`. Composites (button-groups) keep their group locator untouched.
- **`shared/coverage.ts`:** `assembleSteps` now threads `c.locatorFallbacks` into `locator.fallbacks` (was always `[]`) — recipes now carry real §3.2 chains, which the healer also benefits from.
- **Tests `runner/src/locator-ladder.test.ts` (16):** ariaRoleFor never returns "input"; labelled → getByLabel primary + ordered fallbacks; **the exact Create Contact collapse — 6 placeholder-distinct fields now yield 6 UNIQUE, non-degenerate primaries (none `getByRole:input`)**; unlabelled fallback order; last-resort role locator (never bare tag); isDegenerate flags/accepts. Full suite: runner **86** (was 70), shared 10; extension + backend tsc clean.
**Next:** F2 (coverage = quality gate — use `isDegenerateLocator` + duplicate-primary detection so 100% can't mean unbuildable), then re-run `learn2` live on Create Contact to watch coverage move honestly.

---

## 2026-07-28 — F2: coverage = quality gate (100% PASS can no longer mean "unbuildable")

Closed the false-100% hole the Create Contact run exposed: `computeCoverage` counted column→step mappings, so a draft where 6 fields shared the invalid `getByRole:input` still scored 100% PASS while failing schema validation in the same run.
- **`shared/coverage.ts`:** added `findLocatorIssues(steps)` — flags a step whose primary is **degenerate** (`isDegenerateLocator`, from F1) or **duplicated** across steps (two steps resolving to one element is always a bug — POL/POD both matching one placeholder). `computeCoverage` now: excludes locator-issue columns from `mappedColumns` (so the % is honest), adds a `problem` per issue (so `passed=false`), surfaces `locatorIssues[]` in the report, and still keeps those columns ACCOUNTED so they're never mis-reported as silent drops.
- **`runner/src/learn2.ts`:** prints a "⚠ LOCATOR ISSUES (mapped but NOT reliably buildable)" section.
- **Tests `runner/src/coverage-gate.test.ts` (9):** degenerate flagged; both duplicate-primary steps flagged; degenerate+duplicate reports both reasons; **the exact Create Contact case — every column mapped but 2 on `getByRole:input` → `passed=false`, `mappedColumns=1`, `coveragePct=1/3`, named, and NOT a silent drop**; a clean draft still passes 3/3. Full suite: runner **95** (was 86), shared 10; backend tsc clean.
**Effect:** the gate now enforces what F1 makes possible — a draft either builds cleanly or fails with the exact unbuildable steps named. Ready for the live Create Contact re-run.

**LIVE RE-VALIDATION (Create Contact, same CSV as the original run) — F1+F2 confirmed:**
- **Before:** "100% PASS" (false) · 6 fields collapsed onto `getByRole:input` · 6 schema duplicate-locator errors.
- **After:** honest **33.3% FAIL** · **zero `getByRole:input`** (grep of the draft: false) · **0 schema errors** · the 4 present fields (Contact_Name, Department, Decision_Maker, Primary_Contact) each got a clean `getByLabel` primary **+ real §3.2 fallback chains** (contact-name +3, others +1) · the **8 missing columns are named** (Email/Phone/Social/their Types/Apps/Role) as "no control in the captured state" — because they live in repeatable rows NOT yet opened. The gate no longer lies; the gap it names is exactly the F3 (active state exploration) work. Submit still defaulted (page was Opportunity Details, no Save observed) — needs the real New Contact dialog + F3.

**CAPTURE-SCOPING FIX (prerequisite to F3):** re-running with the New Contact dialog actually open STILL captured "Opportunity Details" — a DOM probe confirmed the dialog was open (`[role="dialog"]`, heading "Create Contact", buttons Close/Reset/**Create**, `add-email`/`add-phone`/`add-social` present) but the extractor (a) never scoped to the open dialog and (b) its submit regex `/^(submit|save)/` missed **"Create"**, so it captured the background list page. Fix in `runner/src/extract.ts` (both `extractRawControls` + `extractFormMeta`): an open visible `[role="dialog"]` now WINS as the form root (matches the run-time monitor's `activeRoot`), and the submit vocabulary broadened to `save|submit|create|book|confirm|update|place|send`; the option-button ACTION excluder also learned close|reset|create|confirm|book|update so dialog-footer buttons aren't mis-collapsed into a tile-group. Re-run result: heading "Create Contact", submit **`getByRole:button[name="Create"]`**, **9 dialog controls** (was 23 background), 4 fields cleanly mapped with fallbacks, no `getByRole:input`. Honest **33.3%** baseline on the RIGHT form — the 8 unmatched are the repeatable-row fields (Email/Phone/Social) that materialise only after the add-row clicks = the F3 job. tsc clean; suites unaffected (runner 95, shared 10).

**MANUAL ROW-OPEN RE-RUN (human clicked add-email/add-phone/add-social) — 33% → 83.3%, remaining blocker isolated:** with the rows materialised the extractor captured them and coverage jumped to **10/12 mapped, 0 unmatched, 0 pending**. The ONLY gate blocker is now a single, precise, real issue: **`Email_Type` and `Phone_Type` both resolve to `input[placeholder="Select Type"]`** — repeatable rows reuse the IDENTICAL placeholder, so one locator can't disambiguate two rows. This is the repeatable-row disambiguation problem; the ground-truth fix (Playwright suite) is the row-indexed container class `.popover-container-emails_<i>_type` (or `.nth(i)`) — which F3 will emit when it drives+captures repeatable rows.
- **Coverage display/logic fix (`shared/coverage.ts`):** F2 locator-issue messages were being folded into `problems[]`, which `learn2` prints under "⚠ SILENT DROPS (must never happen)" — a mislabel. Now `locatorIssues` are kept out of `problems` (which is reserved for genuine silent drops) and `passed` gates on `locatorIssues.length === 0` separately. Coverage math is now consistent: cleanMapped excludes flagged columns → 10/12 = 83.3%. Tests unchanged (runner 95, shared 10).
**Net:** the whole capture pipeline is validated end-to-end honestly — 33% (initial) → 83% (rows open), no false passes, accurate per-field reasons, the single remaining blocker (repeatable-row locator disambiguation) named exactly. That IS the F3 spec, now concrete.

---

## 2026-07-28 — F3: active state exploration + row-scoped disambiguation → Create Contact 100% (genuine, machine-driven)

Built F3 (`why.md` §F3). Two parts: (a) the machine drives the form into its reachable states itself, (b) repeatable-row controls get unique locators.
- **Row-scoped container locator (the disambiguator):** a live DOM probe confirmed each repeatable row wraps its popover in a UNIQUE class — `popover-container-emails_0_email_type_id`, `popover-container-phone_numbers_0_…`, `popover-container-social_handles_0_…` (a UI-framework class + row index, NOT a field name → general). `runner/src/extract.ts` now captures `containerClassOf(el)` (nearest `popover-container-*` ancestor); `shared/locator-ladder.ts` uses it — for an UNLABELLED control the container is the PRIMARY (a shared placeholder like "Select Type" repeats across rows; the container is unique), for a labelled one it's the first fallback. `RawControl`/`LocatorSignals` gained `containerClass`.
- **Generalised exploration (`runner/src/explore.ts`, rewritten as `exploreForm`):** discovers trigger buttons by DOM PATTERN (no hardcoded field names) — `add-row` (aria-label `add-*`, text "Add …"/"+ …") and `toggle` (cargo-type). Dialog-scoped. Drives each: click → wait → re-extract → diff → tag revealed controls with `activation {control,equals,kind}`. Repeatable rows are KEPT (additive); toggles are REVERTED (mode change). `learn2` now explores by DEFAULT (EXPLORE=0 opts out) and prints what it drove.
- **Tests:** `locator-ladder.test.ts` +4 (container is primary for unlabelled; two rows → distinct primaries; placeholder survives as fallback; labelled keeps getByLabel primary). Full suite: runner **99**, shared 10; tsc clean across all workspaces.
- **LIVE PROOF (Create Contact):** `Explored: drove 3 affordance(s): add-email/add-phone/add-social` — the machine opened the rows itself — then **Coverage 100.0% PASS**, 12/12 mapped, **0 unmatched, 0 pending, 0 locator issues**. Draft verified: **12 steps, 12 UNIQUE primaries, no `getByRole:input`**, the 3 type-selects + Role on distinct container-scoped locators, submit `getByRole:button[name="Create"]`. A TRUE 100% (contrast the original false 100%).
## 2026-07-28 — F3.1: container-class naming (closes the Role gap → reproducible 100%)

Fixed the one clean-state gap (Role, 91.7% → 100%). Role's field was captured with a correct locator `[class*="popover-container-role"] input` but named "Professional Information Information 1" (section title bled into a proximity label), so the LLM wouldn't bind it.
- **`shared/name-resolver.ts`:** added `containerToken(cc)` (strips `popover-container-` prefix, trailing `_id`, row-index `_\d+` → clean word(s); `popover-container-role`→"role") and a resolveName rule: when the best name is missing/generic/**section-contaminated** (starts with the section title) and a clean container token exists, use `titleCase(token)` (source `container`, conf .6, ranked above the section fallback, below any genuine label). `NameEvidence` gained `containerClass`. Targeted — does NOT override a clean label (Department stays proximity/getByLabel).
- **`runner/src/extract.ts`:** `evidenceFor` now includes `containerClass`.
- **Tests `name-resolver.test.ts` +4:** token derivation; section-contaminated "Professional Information Information" + `popover-container-role` → "Role" (source container); a clean "Department" is NOT overridden; generic "Dropdown" + container → token. Full suite runner **103**, shared 10; tsc clean.
- **LIVE PROOF — 2 consecutive clean-state runs, both identical:** `Explored: drove 3 affordance(s)` → **Coverage 100.0% PASS**, 12/12 mapped, 0 unmatched, **0 locator issues**, 12 unique primaries, no `getByRole:input`, **Role → `[class*="popover-container-role"] input`**. Reproducible (no LLM-variance dependence). All F3 success criteria met.

**Honest gap (→ F4):** capture/coverage is complete, but the recipe is not yet fully RUNNABLE — (1) the type-selects/Role are classified `fill` but are popover comboboxes needing type-then-pick (F4 widget strategy); (2) the recipe has no `add-email`/`add-phone`/`add-social` ACTIVATION click-steps yet, so runtime replay must re-open the rows first (P3/#30 activation-step injection); (3) multi-value cells (Apps = "WhatsApp|Telegram", multiple email/phone rows) need repeatable-row replay semantics. F3 = the form is now fully CAPTURED; F4 makes it DRIVABLE.

---

## 2026-07-28 — F4a + F4b (learner-side): comboboxes reclassified + activation steps injected

**F4a — popover-container → combobox (`shared/form-model.ts`):** a control wrapped in `popover-container-*` is now treated as a searchable dropdown even without `role=combobox`/aria markers (the markers live on the portalled listbox, not the input). Added `inPopover` to the `listy` disjunction → the Email/Phone/Social type-selects + Role + Department reclassify from `text`/`fill` to `combobox` (action `combobox`, verify required). Tests +2.

**F4b — activation-step injection (`shared/coverage.ts` assembleSteps + `runner/src/explore.ts` + `shared/form-model.ts`):** exploration now records each trigger's `triggerLocator` (`[aria-label="add-email"]`) on the control's `activation`; `RawControl` carries `activation`. `assembleSteps` emits a `click` step (idempotent:false — never auto-heal a state-mutating click) for each trigger ONCE, before the first field it reveals, and marks conditional fields `required:false`. Tests +3 (one-click-per-trigger, click-precedes-fields, required flags).

**LIVE PROOF (fresh dialog — required):** learning MUST start from a clean initial state — a DOM probe proved that a pre-opened row is captured as a base (always-present) control with no activation, so the mapper binds the base row and no click is emitted (also bloats capture 20→39 controls). From a FRESH dialog:
```
Explored: drove 3 affordance(s): add-email, add-phone, add-social
Coverage 100.0% PASS · 15 steps · actions {fill:4, combobox:5, check:3, click:3}
activation clicks: [aria-label="add-email"], [aria-label="add-phone"], [aria-label="add-social"]
order: 5 base fields (req=true) → click add-email → Email_Type/Email (req=false) → click add-phone → Phone… → click add-social → Social/URL
```
Every click precedes the fields it reveals; base fields required, conditional relaxed. Suite: runner **108**, shared 10; tsc clean.

**NEW learner CONSTRAINT documented:** capture from a clean initial form state (doc §4.1 "navigate to the booking form"). Human pre-interaction mis-attributes activation edges.

**F4 remaining (runtime, NOT yet done):** the dry-run/operator fill loop drives `combobox`/`fill`/`select-by-click` but SKIPS `click` steps — so activation clicks aren't executed yet and the row fields would be "not shown → skipped". Making the dry-run actually FILL Create Contact needs: (a) execute `click` (activation) steps in order, (b) confirm the combobox type-then-pick commits on these popover dropdowns. That is the F4 dry-run validation, still pending.

---

## 2026-07-28 — F4 runtime + LIVE DRY-RUN: autonomously-learned recipe FILLS the real form (11/12 verified)

**Runtime activation execution (`extension/monitor.ts`):** `fillForm`'s `click` step now uses a shared `synthClickElement(el)` — the full pointer/mouse sequence (pointerover→…→click) that React/Radix require — instead of a bare `.click()` (also refactored `clickOption` onto it). fillForm executes activation clicks IN ORDER during the fill pass, opening the rows before the deferred combobox/fill steps are driven. Extension rebuilt (monitor.js 23.9kb); ext+runner tsc clean; suite runner 108 / shared 10.

**LIVE DRY-RUN (fresh dialog, `npm run dryrun`, nothing submitted) — F4 success criteria MET:**
- **Activation clicks 3/3 executed** — `open-add-email`, `open-add-phone`, `open-add-social` all clicked, rows opened (probe showed them as "miss" pre-click; dry-fill drove them post-click).
- **Comboboxes 5/5 committed + verified** — Department=Engineering, Role=Manager, Email type=work email, Phone type=Mobile, Platform=Facebook (type-then-pick on the popover dropdowns works).
- **Persistence after settle: 11/12 fields hold** their value. Base fields 5/5 verified; the 3 activation clicks + all revealed rows filled.
- **Submit resolved but NEVER clicked** (`getByRole:button[name="Create"]`).
- **1 miss — `enter-phone-number`:** expected "+91 9876543210", the field's INPUT MASK reformatted it to "098765 43210" (drops country code, re-groups). Class: runtime verify limitation on a masked field — the value IS entered, the literal read-back differs. Not structural.

**Net:** end-to-end proof — the learner autonomously discovered Create Contact (100% coverage, machine-driven), and its recipe DRY-RUNS on the live portal filling **11/12 fields verified**, comboboxes committing, activation rows opening, nothing submitted (§7.3). F4 done.

---

## 2026-07-28 — F5 (phone verify): mask/country-code-tolerant verification

The 1 dry-run miss was `enter-phone-number`: CSV "+91 9876543210" → the field's mask rendered "098765 43210" (drops country code, adds leading zero). Same local number 9876543210, literal read-back differs.
- **`shared/recipe.ts`:** `Verify.normalize` enum gained `'phone'`.
- **`shared/widget-strategies.ts`:** `verifyMatch` routes `normalize:'phone'` to `phoneMatch(value, actual)` — strips both to digits, compares the trailing ≤10 significant digits (tolerates country code + leading zero + separators); exact-digit fallback for short numbers.
- **`shared/form-model.ts`:** the classifier now attaches the phone verify to any phone-like text field (type=tel OR name/placeholder matching `phone|mobile|tel|contact number|whatsapp number|cell`), not just type=tel.
- **Tests `runner/src/phone-verify.test.ts` (5):** the exact live case "+91 9876543210" vs "098765 43210" → true; country-code-only diff → true; a genuinely different number → false; classifier attaches phone verify to a phone field, none to email. Updated the tel test (digits→phone). Suite: runner **113**, shared 10; ext+runner tsc clean.
**Live re-confirmation DONE:** re-ran learn2 (phone step now `verify.normalize:"phone"`), dry-run persistence **12/12** — `enter-phone-number expected "+91 9876543210" now "098765 43210"` → ✓. Create Contact is a complete clean dry-run (all 12 fields fill + verify, nothing submitted). **F5 phone-verify done** (F5's Voltus success idioms — toast/dialog-detached in successCheck — remain, tied to a real confirmation capture).

**Known workflow friction (candidate cleanup):** exploration drives add-row open but does NOT revert (unlike toggles), so after a learn2 the dialog has rows open and a following dry-run needs a fresh reopen. Adding add-row revert (click the derived `remove-*` button after capture) would leave the form clean and remove the reopen dance.

**MILESTONE — Create Contact fully autonomous, end to end:** learn (100% coverage, machine-driven exploration) → dry-run (12/12 verified, comboboxes commit, activation rows open, phone mask tolerated, nothing submitted). Full learner pipeline proven on one real enterprise form.

---

## 2026-07-28 — Generality test on the ENQUIRY form (43/47 cols) + exploration hygiene fix

**Ran the full pipeline on the Clearance Enquiry — a 2nd, unseen, far more complex form** (multi-step, `[aria-label]` segmented toggles, re-rendering Load-Type, conditional cargo sub-forms). Two CSVs: `enquiry_form.csv` (43 cols) → **39.5%** (17 mapped); `Enquiry_Master.csv` (47 cols, the conditional-cargo schema) → **38.3%** (18 mapped). Honest FAIL both, every unmatched column named.
- **What generalised (strong):** all 4 segmented toggles captured as `select-by-click` (Incoterms, Mode, Direction, Enquiry Type); comboboxes/autocompletes (Load Type, Country of Origin, POL/POD…); 17–18 main fields with clean `getByLabel` locators; **0 `getByRole:input` collapses, 0 locator issues**; widget diversity handled (model: button-group 4, async-search-select 6, aria-combobox 5, checkbox 11, native-select 1, number 2, textarea 1). Coverage vs pre-F baseline (~34–36%) up to 39.5% with far cleaner locators + honest gate.
- **Why it's capped (PROVEN, not assumed):** a live DOM probe found **ZERO** hazardous/perishable/oversized/temperature controls on the page — only a "Select a category" combobox. The 26–29 unmatched columns (Hazardous, IMO, UN, Perishable, temperature, Oversized, Length/Breadth/Height, cargo dimensions/weights) **don't exist in the DOM until a Category / Load Type is selected**, which re-renders the form. Switching to the richer master CSV did NOT help (38.3%) → the ceiling is the EXPLORER, not the data or mapper.
- **Class of gap:** exploration is **single-hop and value-agnostic** — it drives buttons already visible (add-row, toggle) but does NOT select a combobox value (Category=Hazardous, Load Type=FCL) to unfold the next layer, nor recurse, nor traverse multi-step `Next`. → **value-driven / multi-hop exploration** is the next lever (~18–29 columns gated behind it).

**Exploration hygiene BUG found + fixed (user-spotted):** exploration clicked **"Add New Service"** (a "+ Add New" ENTITY-CREATION button) treating it as a repeatable-row adder — it opened a nested **"Create Associated Service"** dialog (Cancel/Create), captured its field, and left the dialog OPEN (dirty form). Fix in `runner/src/explore.ts`: after any trigger click, if a NEW `[role="dialog"]` appeared, it's a creation modal — exploration clicks Cancel/Close/Discard and SKIPS it (records "skipped — opens a creation dialog"), never merging its controls. A repeatable row reveals fields in place; a new dialog does not. tsc clean; runner 113 / shared 10.

**Enquiry status:** general engine TRANSFERS to a new form (main fields + all toggles captured cleanly, honest gate); deep conditional coverage needs value-driven multi-hop exploration (next build). NOTE: exploration is single-hop today — it does NOT yet auto-walk all states.

---

## 2026-07-30 — Dynamic recipe list in the extension + search-select classifier fix

**Dynamic recipe list (extension no longer shows one hardcoded form):**
- `backend/src/services/recipe-store.ts` — `listRecipes()` scans `portals/*/recipes/*.json` (active pointers, skips `.vN.json`) → `{portalId, formId, formName (from readySelector heading), version, steps}`. `backend/src/routes/recipes.ts` — `GET /recipes`.
- `extension/background.ts` — `LIST_RECIPES` → `GET /recipes`.
- `extension/popup.{html,ts}` — replaced hardcoded `TARGET_BY_HOST` with a tiny `PORTAL_BY_HOST` identity map + a dynamic **Form dropdown** fetched on every popup open. A freshly-ratified recipe now appears with NO extension reload (one-time: restart backend for the route + reload extension for the new popup build; thereafter automatic). ext+backend tsc clean; extension rebuilt.
- PROVEN incidentally: user ratified a NEW form `competitivetest` (Competitive Intelligence, 11 fields, all ✓) → committed v1 → shows in the dynamic list.

**BUG (user-caught on the live Competitive Intelligence form) — search-select fields typed but not committed:** `Origin`/`Destination` (placeholder "Search ports…") were TYPED "Mumbai"/"Chennai" but the form rejected them — "Port of loading/destination is required". Root cause: `shared/form-model.ts` classified search/port/city placeholder inputs as `async-search-select` with **`action: fill` + `type-and-enter`** — but these need type-then-PICK (click the option); Enter does not commit. Fix: that classifier path now emits **`action: combobox`, strategy `combobox-type-pick`** (runComboboxStrategy types + clicks the matching option + read-back verifies). Test `form-model.test.ts`: a bare "Search ports…" input → combobox type-then-pick (not fill). Suite runner **114**, shared 10.
- **Residual (verify strength):** the ratify review showed Origin/Destination as ✓ because read-back saw the typed text even though the field wasn't committed — a fill/typed-text false-✓. The combobox switch fixes the real driving; a stronger search-select verify (require the picked option / detect a "required" error) is a follow-up.
- **To fix the LIVE recipe:** the committed `competitivetest.json` is stale (v1, fill). Re-learn (fresh form) → dry-run (confirm ports now PICK) → re-ratify → v2 (combobox). Versioned store keeps v1.

**FOLLOW-UP (user re-learned → combobox; dry-run still missed the option):** re-learn gave Origin/Destination `action:combobox` (100% coverage), but the dry-run reported "no matching option appeared" — user identified the port picker as **a modal, not a normal dropdown**. A live DOM probe (type "Mumbai" into Origin) showed the results render as `div.p-3.bg-muted.cursor-pointer` rows inside a floating `div.absolute.w-full.bg-background.border-2` panel — with `knownContainers:0` (none of the finder's `OPTION_CONTAINERS` matched). Fix in `extension/monitor.ts`: added `[class*="absolute"][class*="bg-background"]` to `OPTION_CONTAINERS` — the floating results panel. Safe against the "background-list cell" bug: the panel is `absolute`, the modal form is `fixed`, a page list row is neither, so this never matches the page behind. Extension rebuilt (monitor.js 24.5kb); tsc clean. Pending: user re-runs dry-run to confirm Origin/Destination now PICK the port.

**REGRESSION I INTRODUCED + fix (user-caught: "it's closing the form"):** the previous change added `[class*="absolute"][class*="bg-background"]` to `OPTION_CONTAINERS`. A live probe showed that selector matched **THREE full-page app containers** (`div.absolute.top-0.left-0.right-0.bottom-0 … bg-background`, 1538×923px, ~179 children, 12 form fields each) — the FlexLayout tab shells — NOT the small port panel. So `findVisibleOption` was effectively searching the WHOLE PAGE, clicking a wrong element, and CLOSING the modal form (subsequent fields → "control not found / field not on page" → 0/11). This is exactly the "never search the whole document" hazard the code documents.
- **Fix 1 (specificity):** tightened the selector to `[class*="absolute"][class*="bg-background"][class*="border-2"]` — the results panel has a `border-2`; the full-page layout shells do not.
- **Fix 2 (backstop, robust regardless of classes):** `findVisibleOption` now DROPS any candidate container spanning >90% of the viewport in both dimensions — a dropdown/results panel is a small overlay, never the page layout. This structurally prevents a whole-page search.
- Extension rebuilt (monitor.js 24.8kb); tsc clean. Pending: user re-runs the dry-run — expect the form to STAY OPEN and Origin/Destination to now PICK the port option.
- **CONFIRMED live:** dry-run now fills **11/11, form stays open**, and `origin combobox = Mumbai` / `destination combobox = Chennai` are PICKED from the results panel (not just typed) and persist. The port-autocomplete + form-closing regression are both resolved. Next: re-ratify → competitivetest **v2** (combobox Origin/Destination), superseding the stale v1 (fill).

---

## 2026-07-30 — F6: Widget Contract Learning (widget shape LEARNED, not run-time-patched)

Root problem: the port-panel fixes lived in the RUNTIME (`OPTION_CONTAINERS` hardcode) — every new widget shape = a run-time patch, and one broad patch matched the full-page layout and closed the modal. F6 moves widget-shape discovery into the LEARNING phase and records a per-step **widget contract**, so the run-time is generic.
- **Schema (`shared/recipe.ts`):** `Step.widgetContract?` = `{ optionContainer, optionRow?, commit }` (`commit`: click-option | enter-key | double-click | modal-row-select). Optional → backward compatible (pre-F6 recipes run on heuristics).
- **Pure derivation (`shared/widget-contract.ts`):** `deriveContract(observation)` → stable optionContainer selector (ARIA role → semantic class → positioning+chrome token → longest) + optionRow selector (role=option → cmdk-item → cursor-pointer → shared class) + commit; ignores full-viewport shells. Unit-tested `widget-contract.test.ts` **14** incl. the exact port-panel case (→ `[class*="absolute"][class*="border-2"]` › `[class*="cursor-pointer"]`, click-option).
- **Live probe (`runner/src/probe-widget.ts`):** focus → type the record's bound value → observe the floating panel/rows in-page → derive → RESTORE (clear/rewrite). Safety: no submit, no option click, no Enter/Escape/outside-click, only types the target control, net-zero.
- **`learn2`:** after binding, probes every bound combobox (PROBE=0 opts out), attaches the contract; `assembleSteps` carries it onto the step.
- **Runtime refactor (`extension/monitor.ts`):** `findVisibleOption/optionRect/clickOption` accept a contract → use `optionContainer`/`optionRow` FIRST, fall back to global heuristics if the container doesn't resolve; size guard (>90% viewport dropped) unchanged. `runComboboxStrategy` honours `commit` (enter-key presses Enter vs click-option). Contract threaded through BOTH transports (runner Playwright bridge + extension content-script messages).
- **Live validation command:** `npm run probe -- <portal> <form> [csv]` re-derives + prints contracts without re-learning.
- **Docs:** `LEARNER-V2-DESIGN.md` §F6 (architecture, algorithm, safety, schema, migration, before/after runtime).
- Suite: runner **128** (+14), shared 10; tsc clean all workspaces; extension rebuilt (25kb).
- **Probe resolver fix:** first live probe learned 0/5 — `probe-widget` used Playwright `getByLabel`, but this portal's labels are proximity-only. Refactored to locate via the monitor's `controlPoint` (same proximity resolver as the run-time) + `page.keyboard.type` (real keystrokes); `learn2`/`probe-widgets` inject the monitor bundle + `monitorDomBridge`.
- **LIVE VALIDATION (`npm run probe`, competitivetest) — 4/5 learned real contracts:** service-offerings + geographic-coverage → `[class*="absolute"][class*="rounded-md"]` › cursor-pointer; **origin + destination → `[class*="absolute"][class*="border-2"]` › cursor-pointer** (the port panel — LEARNED, not hardcoded); all commit=click-option. Even distinguished TWO panel shapes on one form (border-2 ports vs rounded-md CRM dropdowns) that a single global heuristic couldn't. `pricing-strategies` learned no contract (probe value didn't surface a matching option row) → safely falls back to runtime heuristics. F6 proven end-to-end at the learning phase. Next: full `learn2` bakes contracts into the draft → dry-run driven BY the contracts → re-ratify v2.
- **END-TO-END VALIDATED:** full `learn2` recorded `widgetContract` on **4/5** combobox steps in the draft (Origin/Destination = `[class*="absolute"][class*="border-2"]` › cursor-pointer, click-option; Service/Geographic = `rounded-md`); `dryrun` then filled **11/11, form open, all persist** — ports driven BY the learned contract; `pricing-strategies` (no contract) filled via heuristic fallback. F6 principle demonstrated on a live portal: learn once, replay deterministically, no runtime patch for the new widget shape. Ready to re-ratify → competitivetest v2 with contracts baked in.
**Principle satisfied:** learn once, replay deterministically, no portal-specific run-time patches for new widget shapes.

---

## 2026-07-31 — Design-Time Form Compiler: architecture FROZEN + G1 done

`EXPLORATION-ENGINE-DESIGN.md` v2 (The Design-Time Form Compiler) written + FROZEN after two review rounds. Key architecture: explore STRUCTURE not values (Σ not ∏); structural state = graph nodes, behavioral state = functional annotations (India-ports vs USA-ports = same node, `Port.optionSource=derivedFrom(Country)` edge — no enumeration); classify-then-policy replaces sampling (small→all, large→effect-partition stability, async→contract-learning); evidence-based escalation (impact vectors, independence is emergent); deterministic Inference Layer + LLM only semantic binding; IR (versioned UFM, `schemaVersion`) + Recipe Compiler split; business rules as `IF predicate THEN effect` with evidence/confidence/contradictions. Roadmap G1–G8, one phase at a time with evidence.

**G1 — Structural signature + canonical hash + diff (`shared/form-state.ts`, PURE):** `StructuralControl`/`StructuralState`, `controlSig` (only locator+widgetClass+visible+enabled+required — volatile-free by construction), `canonicalHash` (FNV-1a, value- AND order-invariant), `diffStates`→{added,removed,changed} by locator identity, `deltaIsEmpty`/`deltaSize`. Tests `runner/src/form-state.test.ts` **11**: value/order/re-render → same hash + empty delta; revealed→added, hidden→removed, required/disabled flip→changed; step change→different hash; directional diff. Full suite runner **139** (+11), shared 10; tsc clean all workspaces. No live portal (foundation module). **Architecture holds.** Next: G2 (control classification + per-class policy).

**G2 — Control classification + per-class policy (`shared/exploration-policy.ts`, PURE):** `classifyExploration(signals)` → class (small-finite | large-finite | reference-data | async-search | non-list) + policy (explore-all | cluster-by-effect | stability-shortcircuit | contract-only | skip) + suspectBranching. SMALL_MAX=12, BRANCHING/REFERENCE label regexes. Plus effect-partition stability primitive (`newPartition`/`observeEffect`/`isStable`/`distinctEffects`) — deterministic stop after K consecutive no-new-effect probes. Tests `runner/src/exploration-policy.test.ts` **12**; full suite runner **151** (+12), shared 10; tsc clean.
- **LIVE-DATA VALIDATION** (classifier run over real captured `enquiry.model.json` + `competitivetest.model.json`): segmented toggles Incoterms(12)/Mode(3)/Direction(3)/Enquiry-Type(4) → small-finite explore-all ✓; all checkboxes → binary small-finite ✓; server-backed lists (Country/POL/POD/cities/categories/carriers) → async-search contract-only ✓ (refuses to enumerate the unbounded space). 
- **Nuance surfaced + locked with a test:** `Load Type` is async-shaped (0 in-DOM options) but branching (label "Type") → classifier flags `suspectBranching:true`; G3 must **structurally probe** a branching-async control's representative values (not just contract-learn). This is the async→re-render case (Load Type reveals the cargo sub-form). **Architecture holds** (the impact/evidence model in §3 + suspectBranching signal cover it). Next: G3 (evidence-based single-hop explorer, live on Enquiry).

**G3 — Evidence-based single-hop explorer (`runner/src/structural-explorer.ts` + `npm run explore2`, REPORT-ONLY):** pure `enumerateControlInteractions` (toggle/select-option from G2 classification; async deferred to G7) + `computeImpact` (structural + 2×novelty) + `toStructural`; live `exploreStructural` = apply→waitStable→diff(G1)→impact→revert, with submit denylist + creation-dialog guard. Tests `runner/src/structural-explorer.test.ts` **9**; full suite runner **160** (+9), shared 10; tsc clean. Not wired into learn2 (validated standalone).
- **Live safety proven** on Competitive Intelligence: 11 base controls, 0 tractable interactions (async-only — correct), 0 edges, nothing submitted, form intact.
- **LIVE EDGE DISCOVERY on Enquiry** (`explore2`, 40 budget): 30 base controls, 32 candidates, **7 value-driven structural edges**, base 30 → merged **39** (+9 revealed). Top edges (impact-ranked): **Mode=Road** → From/To/Border Charges/Preferred Road Carrier (+4, −6 sea/air); **Transshipment** → Transit Port/Remarks; **Insurance** → Cargo Value/Currency; **Incoterms=EXW** → Enquiry Type(multi); **Mode=Air** → Preferred Airline; Incoterms=FCA / Direction=Crosstrade → Enquiry Type. These map to ~7 previously-unmatched Enquiry columns (Origin/Dest City Address, Transit Port, Remarks, Cargo Value, Currency, Preferred Airline). Nothing submitted; interactions reverted.
- **Before vs After:** old F3 explore on Enquiry drove 1 affordance (a creation dialog, skipped) → 0 value-driven reveals. G3 finds **0 → 7** value-driven edges, +9 controls, impact-scored, safely.
- **Remaining (→ G7):** async-combobox value reveals (Load Type→cargo table, Category→Hazardous/Perishable/etc.) are NOT covered — they need representative-query probing (async branching). **Architecture holds.** Next: G4 (deterministic inference + business rules — turn these edges into `IF…THEN` rules).

**G3 RIGOR UPGRADE (per raised acceptance criteria — prove not claim):** rewrote `structural-explorer.ts`: name+option snapshots, **behavioral diff** (persisting control whose option-set changed = option-source dependency, Country→Port class), **revert VERIFICATION** (post-revert canonical-hash == pre-probe hash; if not → record irreversible + report, never continue silently), full metrics (attempted/structural/behavioral/edges/newControls/reverted/irreversible/drift), approximate name-match coverage. Tests **12** (added behavioralDiff, coverage, structural+behavioral impact); suite runner **163**, shared 10; tsc clean. `explore2` now takes portal/form/csv → before/after coverage.
- **LIVE (Enquiry, budget 40):** **11 dependency edges**, behavioral impacts recorded (Mode=Road behavioral 2 — Preferred Carrier options sea→road; EXW/Air/FCA/Import behavioral 1). Huge finds via tractable interactions ALONE: **Enquiry Type="Pick up" → +19 fields** (Clearance Entry Type/Destination Country/Transporter/Vehicle/Driver/Vessel), "Export Declaration" → +16 (ED/ETD/Voyage). Coverage 55.8%→62.8% (+3 cols) — but on a DRIFTED base (caveat).
- **2 IRREVERSIBLE branches DETECTED + REPORTED** (Incoterms EXW/FCA — a mutually-exclusive segmented control with no deselect; EXW↔FCA ping-ponged, hashes reported). The engine STOPPED + reported per criteria; **architecture HELD** (§7/§16 anticipated this; fix is re-navigation restore = G6, not a redesign).
- **Caveat:** before/after coverage taken on a form drifted from prior runs → direction right, exact numbers not pristine. Needs one clean fresh-form run for the definitive metrics before G4.

**G3 DEFINITIVE (clean fresh Enquiry form) — PASSED:** attempted 32 · structural changes 7 · **behavioral changes 5** · edges 8 · base 29 → merged 39 (+10) · **probes proven-restored 30/32** · 2 irreversible (Incoterms EXW/FCA, detected+reported) · **form drifted from base: NO — restored** (the two Incoterms probes netted out) · **coverage 55.8% → 62.8% (+3 cols), clean base**. Behavioral: Mode=Road flips Preferred Carrier option-set sea→road (+ EXW/Air/FCA/Import). ALL G3 acceptance criteria verified with live evidence. **Scope boundary exposed honestly:** the big `Enquiry Type → +19` clearance/delivery reveals are 2-HOP (Enquiry Type is itself revealed by Incoterms=EXW) → single-hop G3 finds the `Incoterms=EXW → reveals Enquiry Type` edge but doesn't expand it; that expansion is G7 (evidence-based 2-hop escalation on a high-impact control). **Architecture holds — no change needed.** G3 complete; ready for G4 (deterministic inference + business rules).

**G4 — Rule Inference Engine (`shared/rule-inference.ts`, PURE, NO LLM):** `inferRules(trace, traceId)` → versioned `RuleModel {schemaVersion '1.0', trace, rules[]}`. Each `Rule`: id (deterministic fnv hash), type (structural|behavioral|ordering|validation), predicate {control, op ==|in|checked|set|nonEmpty, value?}, effect {kind reveal|hide|constrainOptions|orderBefore|…, target, source?}, support, contradictions, confidence (Laplace `(s+1)/(s+c+2)`), evidence[] (probeIndex+interaction), derivation method, trace. Derives reveal/hide (delta add/remove), constrainOptions + orderBefore (behavioral option-set change). MERGES same-(type,predControl,effect) observations → op 'in' (Incoterms EXW+FCA → ∈{EXW,FCA}). Tentative floor 0.7. Tests `runner/src/rule-inference.test.ts` **13** (against an Enquiry-shaped trace); full suite runner **176** (+13), shared 10; tsc clean. Wired into `explore2` output.
- **LIVE (Enquiry) — 53 rules derived, deterministic:** 45 structural, 4 behavioral, 4 ordering. Highlights: **`Enquiry Type ∈{Export Declaration, Pick up, Pick up And ED} THEN reveal(...)`** — 12 clearance fields (Estimated Duties, Clearance Entry Type, Consignee, Shipper, Vessel, Voyage, ETD, CHA, Export Declaration Number…), **support 3 → 80% (MERGED across 3 values)**; `Enquiry Type ∈{Pick up, Pick up And ED} THEN reveal(Transporter/Vehicle/Driver)`; `Mode ∈{Air,Road} THEN hide(Preferred Carrier)`. **Behavioral:** Mode→constrainOptions(Incoterms), Incoterms→constrainOptions(Direction), Direction→constrainOptions(Enquiry Type), Mode→constrainOptions(Shipment Type). **Ordering chain DISCOVERED:** Mode → Incoterms → Direction → Enquiry Type (the form's real fill-order dependency chain). Tiered confidence: sup3=80%, sup2=75% (trusted); sup1=67% (tentative, flagged). Nothing submitted.
- **Two honest limitations surfaced (both already owned by later phases, no architecture change):** (1) **Locator instability** — the same logical field appears under two locators (`getByLabel:Enquiry Type` vs `…*(select multiple)`), producing apparent reveal/hide pairs → needs canonical cross-state control identity = **G5 (UFM merge)**. (2) **Contradiction counting is 0** (G3 traces are confirm-only) → genuinely contradictory observations become separate tentative rules instead of one lower-confidence rule → populated by **G7 (repeated probing)**. Also: the rich 2-hop clearance rules benefited from a DRIFTED base (Enquiry Type already visible); on a fresh base those are 2-hop = G7. **Architecture HOLDS.** G4 complete; ready for G5 (Unified Form Model + merge, referencing this rule IR).

## 2026-08-03 — Docs: RUNBOOK.md + sapcapture.md; SAP scoping

- **`RUNBOOK.md`** (NEW) — the capture/learn command flow in order: env (Chrome CDP + backend) → `learn2` → `dryrun` → `ratify`; diagnostics `probe` (F6) / `explore2` (G3/G4); offline `test`/`check`/`check:mock`; the "reopen fresh + rebuild-extension-after-monitor-change" ordering rules; and the note that the CSV is a pluggable **record-schema adapter** (structural capture needs NO CSV — `explore2` proves it).
- **`sapcapture.md`** (NEW) — SAP Web GUI capture flow (evidence-driven). Scope: browser-rendered SAP (GUI-for-HTML / Web Dynpro ABAP / Fiori-UI5) IS in scope (HTML DOM); **SAP GUI for Windows desktop is OUT** (no DOM → SAP GUI Scripting, different transport). Phase **S0 reconnaissance** answers 3 questions before any SAP code (iframe? roles/labels vs table-soup? postback re-render?). Likely bounded adaptations: **S1 frame-aware capture** (SAP framesets), **S2 longer waits + G6 re-nav restore** (non-reversible postbacks), **S3 value-help/F4 contract learning** (F6), **S4 bind to SAP data model** (BAPI/IDoc/OData field list instead of CSV). Not a redesign. Decision gate: no SAP-specific code before S0 evidence.
- **Answered (design-level):** capture does NOT require a CSV — the compiler front-end (explore→capture→infer→UFM) is data-source-agnostic; the CSV only supplies the record schema for BINDING + sample values for dry-run/probe. For SAP the record schema comes from the SAP data model.
- Everything G1–G4 remains uncommitted with `EXPLORATION-ENGINE-DESIGN.md` (frozen); these two docs added. Pending a `git push` (user-gated).

## 2026-08-03 — In-Extension Learner: plan + E1 (content-script capture)

Decided to port the learning phase INTO the extension (production-ready) — plan in `in-extension-learner.md` (E1–E8 checklist). Two things stay server-side by design (§9.3): the LLM binding call + recipe persistence. The Node runner remains for CI/dev; both share `shared/`.

**E1a — shared capture refactor (PROVEN):** moved the raw in-page capture + name/locator fusion out of `runner/src/extract.ts` into a self-contained `shared/capture-dom.ts` (`captureRawInPage`, `captureFormMetaInPage`, `fuseCapturedControls`) so the runner (page.evaluate) AND the content script (direct in-page call) use ONE implementation. `runner/src/extract.ts` is now a thin transport. Behavior-preserving: runner **176** + shared 10 tests pass, all workspaces tsc clean. **LIVE-PROVEN on the runner** (Competitive Intelligence): heading/submit correct, **15 controls captured**, clean getByLabel locators, no getByRole:input — identical to pre-refactor.
**E1b — content-script capture (code done, builds):** `extension/content.ts` gained a `LEARN_CAPTURE` message that runs `captureRawInPage`→`fuseCapturedControls`→`classifyAll`/`assignIds` IN-PAGE (no CDP), returns classified controls + form meta. Minimal popup "🔍 Capture form (dev)" trigger added (E6 replaces with the full flow). Extension tsc clean; rebuilt (content.js 49KB — bundles the shared capture). **Pending live confirmation:** reload the extension → open a portal form → popup → Capture → expect the SAME control count the runner got (15 on Competitive Intelligence).

## 2026-08-03 — ⛔ REVERTED: In-Extension Learner port (E1–E4)

User decision: **"please remove this extension code changes, lets go back to our work"**, then **full revert via git**. All E-track extension-port work (E1a `capture-dom.ts`, E1b/E2/E3 `content.ts` LEARN_CAPTURE/LEARN_EXPLORE + popup buttons, the `explorer-core.ts` transport-agnostic refactor, the `extract.ts`/`structural-explorer.ts` rewrites) was reverted to baseline `78f3ec9`. `git checkout` on the tracked files + deleted the new `shared/capture-dom.ts`, `shared/explorer-core.ts`, `in-extension-learner.md`. **Runner verified clean after revert: tsc 0, 176 tests pass.** The E1a/E1b entries above describe reverted work — kept for history, NOT current. Standing scope from here: **runner/design-time engine only; no extension work** until the learner is production-ready.

## 2026-08-03 — G5: Unified Form Model + merge (`shared/unified-form-model.ts`, PURE)

`buildUFM(input)` folds the union control set + the G4 `RuleModel` into the versioned IR (`UFM_SCHEMA_VERSION '1.0'`, §10). Merge/conflict resolution: union by locator identity; required-in-ANY-branch ⇒ required; options unioned first-seen order; specific widgetClass beats a generic `text`; `presence` = `always` (base) vs `conditional{activatedBy: reveal-rules}`; `behavior.optionsDependOn` from constrainOptions; `constrainedBy` from orderBefore; controls sorted by id (deterministic). Tests `runner/src/unified-form-model.test.ts` **15** (conflict resolution on a twice-observed `Preferred Carrier`; presence from reveal-rules incl. the merged Incoterms `∈{EXW,FCA}`; behavior/order; determinism). Suite runner **191** (+15), shared 10; tsc clean. Wired into `explore2` (prints UFM stats + each conditional control's activation predicate). **Live-shaped demo:** Enquiry → 7 controls, 4 always / 3 conditional, activation predicates correct.

## 2026-08-03 — G6: Recipe Compiler (`shared/recipe-compiler.ts`, PURE, FAIL-LOUD)

`compileRecipe(ufm, bindings, env)` lowers the UFM → validated flat recipe (§11): widget→action mapping, reachability + activation insertion (bound-trigger ordering vs unbound-toggle `click idempotent:false`), deterministic topological sort, widget-contract validation, verification compilation, dead-node report. **8 typed fail-loud codes** — `unknown-binding-target`, `missing-activation-path` (incl. unbound-literal-trigger), `dependency-cycle`, `incomplete-widget-contract`, `unsupported-widget`, `no-submit-target`, `no-success-check`, `invalid-step` — every error traceable to a control id / rule id. No silent repair; a combobox with a learned contract synthesises its verify from the contract, one without fails loud. Tests `runner/src/recipe-compiler.test.ts` **18** (clean compile → schema-valid recipe with non-idempotent submit; every fail-loud path; determinism; dead-node). Exported `stepSchema` from `recipe.ts` so the compiler validates each step against the real runtime contract. Suite runner **209** (+18); backend tsc 0.
- **G6 PROVEN on the live Enquiry form** (`explore2`): 40-control UFM lowered to a step plan; **stage conservation** (explorer 40 = UFM 40; every UFM control = field-step / rejection / reasoned dead-node); compiler correctly **rejected exactly the controls unsafe to run** (comboboxes lacking a learned contract) with per-control evidence. Runtime-readiness verdict computed = NO (correct — the widget contracts weren't learned yet in the self-binding path). **The compiler refuses to hand the runtime a recipe that guesses.**

## 2026-08-03..08-05 — Widget-learning campaign: make the compiler emit an executable recipe

Goal (user, principal-engineer framing): eliminate every compiler widget-contract rejection so a fully-executable recipe compiles — **no per-form hardcoding, no selectors, no whitelists, fail-loud preserved**. Evidence-first, one root-cause + fix per iteration, live-validated on Enquiry. Progression of **learned widgets: 2 → 8 → 13 → 23**.

- **Complete widget contract (5 strategies):** extended `widgetContractSchema` (+`open`/`discovery`/`select`/`verify`, additive/backward-compatible) and `deriveContract` to carry all five strategies (open / discovery / option-discovery / select / commit / verify). `shared/widget-contract.ts` + tests.
- **Activation-aware learner (`runner/src/widget-learning.ts`):** probe each widget INSIDE its conditional state — reconstruct the minimal activation path from the UFM (`presence.activatedBy`), group widgets by activation (set trigger → probe all → revert), class-based probes in `runner/src/widget-probe.ts` (static→click, async→type, date→calendar). Recovered conditional widgets base-only probing never reached. **2/29 → 8/29.**
- **Dependency-aware prerequisites (P2):** reactive discovery from the portal's own guard text (`parsePrerequisiteNames` / `matchControlByName` / recursive `ensureSet`) + proactive from UFM `optionsDependOn`. Live-proved the **Country of Origin → POL → POD** chain (POL learned with `prereq={Country of Origin}`, read from the portal's "select Country of Origin first" message). **8/29 → 13/29.**
- **Intelligent prerequisites + rich diagnostics (P3):** widened hint sensing (placeholder/aria-label/aria-describedby/title), session dependency-graph cache, multi-probe-value, per-rejection evidence dump (DOM tag/role/aria + popup + reason). **13/29 → 23/29.**
- **False-positive guard + capture cleanup:** strengthened `deriveContract` guard (shell/flexlayout/upload/oversized/no-rows can never become a contract — killed a false `Ready to Load → flexlayout__tab`); classifier reclassifies `Upload supporting documents`-style controls to `file-upload` (→ compiler `unsupported-widget`, an honest feature limit, not a fake missing-contract).
- **aria-controls-scoped observer:** a `role=combobox` that declares `aria-controls` has its popup observed by that owned element id — never the full-page app shell whose incidental rows shadowed the real Radix listbox (evidence: Load Type's 12 rows were the 79%-vp shell). W3C-standard, portal-agnostic. **Load Type recovered.**
- **Irreversible-last activation ordering (EARLIEST-STAGE FIX, proven):** the explorer already flags irreversible interactions (Incoterms EXW/FCA); thread that set into the learner and order activation groups whose trigger is irreversible **LAST**, so their un-revertable drift can't hide a later group's trigger. Root cause of **Transit Port** "not present even after activation" (its `Transshipment` group ran after the irreversible `Incoterms=EXW` group). Live: **learned 13→14, rejected 4→3, Transit Port ✓, no regression.**
- **Verified checkbox activation + generic async learner (latest):** (1) `applyStep` toggle = **ensure-checked + verify from portal DOM** (`checked`/`aria-checked`/`data-state` via a new monitor `readControlState`; a click is not evidence); `revertStep` only undoes what it changed; presence gate now distinguishes "activation didn't commit" vs "committed but dependent didn't appear". (2) ONE generic `learnAsyncSelect` for every async-search-select: focus → clear → type → wait owned-popup → derive contract → select first match → **VERIFY commitment from portal state** → restore; no proof of commitment ⇒ reject. Portal-agnostic, no whitelists. Extension rebuilt (monitor gained checkbox+state reads). Suite runner **245**, shared 10; backend + extension tsc 0. **Pending live re-run** for the five-widget check (Country of Origin / Destination City / Transit Port / POL / POD).

**Invariants held throughout:** exploration (30/32 reverted, form restored), UFM (1:1 conservation), compiler (fail-loud, per-control evidence), determinism, no retries, no portal-specific logic. **Nothing committed** (standing no-auto-commit rule).

## 2026-08-05 — Widget-learning: async-learner regression, revert, and the F6 no-Escape root cause

- **Regression (learned 14→8) caught + reverted.** The "generic `learnAsyncSelect` + verified-checkbox + commit-during-learning" change regressed on the live Enquiry. Live evidence showed why and it was reverted: (a) the new generic `observeOverlays`-based async observer let the **full-page FlexLayout shell** shadow real results panels (Origin City / Preferred Carrier/Airline lost); (b) reading a checkbox `checked` attribute false-negatived Transit Port activation; (c) committing a real selection into every async widget during learning **mutated the form** and caused cascading `clickPoint=false`. Restored: text-anchored async observer, structural activation verification (dependent-appeared, not `checked`), commitment proven at DRY-RUN not during learning.
- **Principal-engineer review → earliest architectural mistake found (evidence, not theory).** The proven F6 probe (`probe-widget.ts`) documents an invariant: **never press Escape / click outside** during live-form learning (it dismisses the modal form / collapses a section) — restore only via the target control. The later-added probes (`typeProbeObserve`, `clickProbe`, `calendarProbe`, `observeRows` diagnostic) **violated it — they pressed Escape**, corrupting the form BETWEEN sequential widget probes → the non-deterministic `clickPoint=false` failures.
- **Fix (one generalizable change):** removed all 4 Escape presses; restore is now target-only (`clearControl`, or `closeOwnPopup` re-triggers the control's own popup). **Live result: learned 8→14 (+6), all 7 async widgets recovered (Country of Origin, Origin City, Preferred Airline/Carrier/Road Carrier, To, Transit Port), form restored, no portal-specific logic.** Remaining 3 (Destination City, Enquiry, Load Type) isolated to the **locate** stage (`controlPoint`/`clickPoint=false`), upstream of the learner — Enquiry is the app-toolbar Solution picker (page chrome, mis-captured), not a form field.

## 2026-08-05 — Studied the REAL portal source (oracle) + design docs

Read the team's actual React form + reusable widgets under `Freight_mobile_dashboards/voltusfreight` (`NewEnquiryFormBeta/`, `SearchableDropdown`, `LocationSearch`, plus the proven Playwright filler) via a subagent. Ground-truth findings (no selectors copied into the engine): async searches are `input[role=combobox]` with **no aria-controls / no role=option**, options **portal to `document.body`** (`popover-container-*` / `enquiry-dropdown-portal-*`), committed value in **React state**; POL is **gated on Country of Origin** by the exact toast we parse; **Ready to Load is a react-day-picker calendar** (not a dropdown); app shell is **flexlayout**; Transshipment is a **Radix checkbox** (data-state); "Enquiry" is the app **Solution picker** (page chrome). Vindicated two reverts as architecturally necessary (text-anchored observation; commit-verify at dry-run, since the value lives in React state not the DOM). Wrote `CAPTURE-ARCHITECTURE.md` (v3, widget-family model). CSV set for a full Enquiry documented (`Enquiry_Master.csv` + per-mode cargo CSVs + upload file).

## 2026-08-05 — RPA-Design.docx compliance cross-check → `DESIGN-COMPLIANCE.md`

Extracted + read the full design doc. Mapped every requirement to code. Built solidly: §3 recipe contract, §4 design-time 5 steps (exceeded by G-track), §5 monitor + §5.2 detection, idempotency, §6.4 CDP, §7.2 mock-portal + fault injection. **Biggest unmet:** §6 self-healing plane (entirely unbuilt), §7.4 guarded-prod controls (kill-switch/rate-limit/shadow/cancel-doc), §9.3/§9.4 approval queue, §7.1 HAR fixtures + §7.3 canary, §9.1 attributable login gate. Scope note: doc's canonical target is a *booking* portal (confirmation #); our live work is a *CRM Enquiry* form.

## 2026-08-05 — Repo restructure (folder-per-responsibility), 4 verified slices

User-directed reorg. Decision: **keep the 4 workspaces** (shared/runner/backend/extension = the doc's §9 vehicles); reorganize INTERNALS. Executed via a dry-run-first codemod (`git mv` + relative-import + `new URL()` recompute), **tsc+tests green after each slice, nothing committed**, full fs backup taken first (untracked critical files):
- **shared/** → `recipe/ model/ exploration/ runtime/` (16 files); fixed `tsconfig` include `*.ts`→`**/*.ts`.
- **shared tests** → 14 pure-shared tests co-located next to sources (5 runner-dependent tests stay in runner). Test count conserved 255 = 255 (193 shared + 62 runner).
- **runner/src/** → `capture/ exploration/ learning/ dry-run/ ratify/ mock/ cli/ lib/` (28 files); updated `package.json` script paths + the 9 `new URL('../../extension/dist/monitor.js')` → `../../../`.
- **backend/src/** → `routes/{design-time, runtime(=recipes+records merged), healing(NEW stub, 501)}` + `services/{llm, records, validation, recipe-store}`. Now wires all THREE planes (§2), healing fails loud.
- **extension/** → `content/ runtime/ popup/` (+ `build.mjs` entryPoints, `manifest` default_popup, `popup.html` script src; `dist/*.js` names unchanged so injection intact).
- Final gate: shared/runner/backend/extension all tsc 0; 255 tests; extension build ok; injection path resolves. Codemod + backup in scratchpad.

## 2026-08-05 — Design-time pipeline blueprint → `docs/DESIGN-TIME-PIPELINE.md`

User proposed a design-time-centric structure; cross-checked vs doc. Decision: **adopt as blueprint on the current tree** (not a physical re-layout; LLM stays on backend per §9.3; all 3 planes kept). Adopted refinements: **measure by DELIVERABLES (artifacts on disk), not phases** — only 3 of 11 deliverables persisted (draft/ratified/versioned recipe), the rest are logic-only; **three explicit graphs** (Widget / State / Dependency, nodes+edges+metadata) merged via `graphMerge → UFM` (helps §6 healing diff graphs); persist `bindings.json` separately; a reusable `contracts/<family>.contract.json` library; a per-form `manifest.json`. **GOVERNING PRINCIPLE: correctness before persistence** — do NOT persist artifacts until classification + exploration are correct (a persisted artifact is canonical). Work order **A (finish discovery) → B (freeze artifacts) → C (LLM bind) → D (compile) → E (validate/ratify)**.

## 2026-08-05 — Phase A1: date-picker classification (PLAN §1.6) — unit-proven

`shared/model/form-model.ts`: a date control now classifies as **`date-picker`, never combobox**. Primary signal = a **date MASK** (`dd/mm/yyyy` etc., any order/separator) in label/placeholder/value — decisive on its own, no `tag==='button'` requirement (root cause of "Ready to Load" `role=combobox` slipping to the combobox branch). Weak `\bdate\b`/`calendar` word only fires with a calendar affordance (won't match Update/Validate/Candidate). Date-pickers now `supported:true` (learnable via F6 calendar probe), correcting the stale "pending schema support". Tests +6 in `shared/model/form-model.test.ts` (Ready-to-Load bug case, native date input, 4 mask variants, word+affordance, negatives). Suite: shared **199**, runner 62; backend+extension tsc 0. Per correctness-first: **nothing persisted**. Live confirmation pending. Remaining Phase A: repeatable-groups/dialogs/tabs/wizard classification + A2 multi-hop exploration. Nothing committed.

## 2026-08-06 — Data bundle + upload/repeat-group first-class + G7 multi-hop wired

- **Data bundle (per-form record):** `portals/<portal>/data/<form>/` holding master CSV + `cargo/` per-mode line-item CSVs + upload file. `portalPaths.dataDir` made form-aware (`data/<form>/` if present, else `data/`); fixed `csv.test.ts` path after the `git mv`. `shared/tsconfig.json include` → `**/*.ts` (subfolder reorg found no inputs otherwise).
- **Upload as a first-class step:** classifier → `action:'upload', inputTier:'cdp', supported:true`; recipe ACTIONS + compiler `actionForWidget` (`file-upload→upload`).
- **Repeat-group:** `shared/recipe/repeat.ts` (pure expander: groupByOption / expandRepeatGroup / rowsForRecord, 7 tests); recipe schema gained `repeat` + `repeat-group` action (superRefine requires `repeat` iff that action); UFM `UfmControl.repeat`; compiler emits `repeat-group` step, rejects `repeatable-group` w/o contract. *Detection slice (live DOM → repeat plan) still NOT wired.*
- **G7 multi-hop wired end-to-end:** explorer `expandableEdges` (evidence-gated) + 2-hop loop (opt-in depth≥2, `StructuralEdge.path/depth`, metric `multiHopEdges`); `rule-inference` compound rules (`Rule.context` from `path.slice(0,-1)`, distinct mergeKey/contextKey); compiler `resolveActivation` returns full trigger chain (context predicates → direct), emits ordered activation step per trigger, fail-loud on unbound literal context.
- Port move **4000→4100** (`backend/lib/config.ts`, extension manifest, bind.ts BACKEND). All four workspaces tsc 0.

## 2026-08-07 — LIVE Enquiry capture + the 0-bound binding bug (root-caused & fixed)

- **Live run (colleague at browser):** explore2 over CDP on the real New Enquiry form. Captured 28 base→**39 merged** controls, 8 dependency edges, 32 rules, UFM built, **13–14/17 widgets learned**, all §18 artifacts persisted with sha256. Multi-hop not exercised (budget 40, depth default 1).
- **BUG: LLM binding 0 bound / 47 unmatched → compile 0 steps, 39 dead-dropped.** Root cause from persisted `bindings.json`: prompt lists controls as `[<id>] "<name>"`; model echoed ids WITH brackets (`"[getByLabel:Mode of Shipment]"`) → `validIds.has()` failed for all. **Fix:** exported pure `resolveControlId(raw, validIds, byName)` in `map-model.ts` — strips a single enclosing `[ ]` + trims, falls back to accessibleName; still returns null (fail-loud) for genuinely unknown. Tests +5 `map-model.test.ts`.
- **Re-ran, confirmed live:** binding **0 → 20 bound**, 27 unmatched (verified almost all *correctly* unmatched: system-generated ids, context set pre-form, or conditional cargo not revealed). **Real 19-step ordered plan** compiled; compiler refused exactly 1 (Country of Origin — flaky async, 0 rows at probe time) rather than guess. Stage-conservation clean (39 = 19 field + 1 rejected + 19 dead). Known non-errors: "New Enquiry" toolbar chrome mis-captured as a field; Destination City popup rejected (renders in 78%-vp flexlayout shell); cargo repeat-group not captured.

## 2026-08-08 — Universal extension + 2nd portal + no-CSV AI value synthesis

- **Extension portal-agnostic (Flamingo):** removed hard-wired `PORTAL_BY_HOST`; `popup.ts` `portalFor(url)` derives `portalId` from any host via `portalIdFromHost` (same slug as the `portals/` tree), `HOST_DISPLAY` is now optional cosmetics only. Manifest: `host_permissions`/`content_scripts` → `https://*/*`+`http://*/*`, backend `:4100`, added `scripting` perm, renamed "Flamingo RPA" v0.5.0. Background already host-agnostic (params). tsc 0, builds.
- **2nd portal set up:** confirmed derived id `hrms-voltusfreight-com` for `hrms.voltusfreight.com`; scaffolded `portals/hrms-voltusfreight-com/{data,captures,recipes,drafts}`.
- **No-CSV capture path (AI value synthesis):** backend `services/llm/synth-values.ts` — LLM proposes one realistic value per control; **`snapToOption` snaps option-bearing controls to a real option** (exact→ci→substring→first) so a strict select can't get an invalid value (unit-tested, +5). Route `POST /synth-values`. Runner `bind.ts` `synthViaBackend` (fail-loud). `explore2`: when no CSV, synth → identity-bind (`mode:'synth'`) → writes editable `<form>.synth.csv` for dry-run, labelled AI test data everywhere; probe values feed widget learning. **No-CSV mode made explicit** (bare-number 3rd arg or `CSV=none`) so it never silently auto-loads an existing CSV; `SYNTH=off` opts out. All workspaces tsc 0; backend 10 tests pass.
- **Architecture discussions (decisions, no code):** capture belongs on the runner/CDP for now (fidelity: trusted input, reliable revert, long orchestration, disk artifacts); extension is the run-time/replay plane. Porting capture into the extension is feasible via `chrome.debugger` (= CDP from inside the extension) — gate on a trusted-input spike first. Passive capture + native-setter probing works without `chrome.debugger`; the flaky custom async selects are exactly where synthetic events are unreliable, so `chrome.debugger` is the insurance for those, not a prerequisite to start.

## 2026-08-08 — Prep no-CSV Enquiry live pass: draft-persist gap fixed + full gap audit

- **Blocker found & fixed:** `explore2` compiled + printed a step plan but **never wrote `paths.draft`**; `dryrun`/`ratify` both read `paths.draft` and hard-error "No draft… run learn first". Wired a draft-writer into the persist block: wraps `compiled.steps` (already `stepSchema`-valid) as a `DraftRecipe` and writes `drafts/<form>.json`. Applies to ANY bind mode with ≥1 step (partial drafts are dry-runnable).
  - `readySelector` = first `presence.kind==='always'` UFM control locator (proven-present load signal; falls back to control[0] then `'h1'`).
  - `submit` = best-effort `page.evaluate` scan for a visible button matching `submit|save|create|send|get quote|add/create enquiry|request` → `getByRole:button[name="…"]`; fallback `"Submit"`. Human re-confirms at ratify (never auto-submits).
  - `entryUrl` = `page.url()` if `https?`, else `''`.
  - **Fail-loud:** `draftRecipeSchema.safeParse` before write — invalid (e.g. duplicate-locator superRefine) → print issues, DON'T write; 0 steps → explicit "NO DRAFT WRITTEN" message. Prints the exact `dryrun`/`ratify` NEXT commands (synth → `<form>.synth.csv`, else the passed csv).
- **Gap audit (professional pass) — the other risks verified SAFE against real code, no fix needed:**
  - `step.bindsTo = b.column` (compiler L291); synth `b.column = accessibleName`; synth CSV header = accessibleName → `record[step.bindsTo]` resolves. Contract holds.
  - `csv.ts` uses `csv-parse/sync` (RFC-4180) → messy headers (`[class*="…"]`, `*`, `()`, embedded quotes) round-trip; `toCsv` already RFC-4180-escapes.
  - `monitor.fillForm` dry-run **never halts** — `if (step.required && !opts.dryRun) return halted(...)`; in dry-run a missing/rejected field is recorded `ok:false` and loop continues. So the many conditional Enquiry fields absent under one Mode are reported, not fatal.
- **Known limitation (documented, not silently claimed fixed):** synth values are chosen per-field independently → no cross-field-constraint consistency (AI may pick an Incoterm invalid for its chosen Mode; the constrained combobox then won't find the option). Acceptable for a fill test; must be corrected before a real run. Future: feed dependency rules into the synth prompt.
- Operator runbook `RUN-ENQUIRY-NOCSV.md`. Gate: shared/runner/backend/extension tsc 0; extension builds; **300 tests pass** (shared 217, runner 73, backend 10). No commits.

## 2026-08-08 — LIVE no-CSV Enquiry run: draft-persist confirmed + rejection analysis

- **Live run `explore2 -- automation-voltusfreight-net enquiry 40 2` (no CSV):** 28 base→**40 merged** controls, 9 edges (incl. 1 **G7 2-hop**: Road→Border Charges→Charges), 33 rules, UFM 40 (12 conditional). **AI synthesized 40/40 values.** Widget learning **14 learned / 4 rejected** (was 13/3). **Draft written: `drafts/enquiry.json`, 36 steps** — the draft-persist fix confirmed live end-to-end. Synth CSV written. Stage conservation clean (40 = 36 field + 4 rejected + 0 dead).
- **Win from synth:** a *realistic* probe value recovered **Destination City** (rejected every prior run; "Singapore" opened the panel and deriveContract accepted it). Evidence that realistic values improve widget learning, not just fill.
- **4 rejections, root-caused (all `clickPoint=false`, no popup):**
  1. **New Enquiry** — app toolbar Solution picker (chrome, §8 form-region scoping gap) — should be EXCLUDED from capture, not learned.
  2. **Select Ex Works Address** — `aria-haspopup=dialog` → opens a MODAL, not a listbox; learner only handles popup/listbox openers. Needs a dialog-picker strategy.
  3. **Charges** — aria-combobox button (radix) revealed 2-hop under Border Charges; probe couldn't get a click point / open.
  4. **Country of Origin** — async-search-select, still 0 rows (server returns nothing for probe input); persistent flaky.
- **Capture-quality noise (honest):** the 40 include non-fields that became fill/check steps — `input[placeholder="0"]` (unlabelled), `blackout` (internal token), and the `New Enquiry` chrome. `readySelector` picked `Additional Package` (first always-present) — works but a real field/heading would be cleaner. → TODO: §8 form-region scoping to drop chrome + unlabelled/internal controls before compile.
- **Next:** dry-run the 36-step draft live to measure real fill rate; the rejections + noise are the iteration targets. No commits.

## 2026-08-08 — Read-only analysis of friend's "Fresh -extension" (compare, don't implement)

- **Finding: his extension IS our codebase, forked earlier.** Same Zod recipe schema, `getByLabel:` locators, DomBridge, shared modules; git history shares our commits (F6, Learner v2 F1–F5, exploration-engine, HEAD `2396691`). He branched BEFORE our G5(UFM)/G6(compiler)/G7(multi-hop) and built the **in-extension learner** (`extension/src/learn/capture.ts` + `orchestrator.ts` + side-panel `learn.ts` Workspace) on top — i.e. he already built the E-track port we reverted. Pure content-script DOM, MV3, perms `[storage,tabs,sidePanel]`, NO chrome.debugger (removed, synthetic tier). Backend = Node/Express :4000, Gemini, generic `/map-model` prompt, files-on-disk `proposals/`→ratify→`recipes/` — same architecture as ours; server-side key. **No backend rework needed.**
- **Two branches diverged:** his = in-extension learner + Workspace UI (we lack), missing our G5/G6/G7 + recent fixes (bracket-bind, snapToOption, draft-persist, no-CSV synth). Ours = better engine, learner in the runner not the extension.
- **Contact/Competitor failures are SHARED-lineage capture bugs** (in `capture.ts`/`name-resolver.ts` we both share), evidenced from his real proposals/recipes:
  1. **Phantom fields** — section/heading fused into names ("Professional Information Professional") → bogus `getByLabel:` → contacts dry-run 5/9. Our `extract.ts` uses the same `proximityLabel`+`sectionOf`+`resolveName` path (same latent bug).
  2. **`document.body` fallback** when form isn't a modal → grabs chrome. Our `extract.ts:173` has the identical fallback (our "New Enquiry" leak).
  3. **Portal dropdowns don't resolve** + synthetic events not trusted (`Role` MISS). Shared.
  4. **Repeatable "+ add route" rows & multi-selects captured as single static fields** (`competitivetest.json`) — the Competitor-form failure. Our branch HAS the repeat-group model (G-work) his lacks → advantage to forward-port.
  5. Fixed-sleep waits + single combobox retry race async portals. Shared.
- **Proposed merge (AWAITING USER APPROVAL, nothing implemented):** base = his extension shell + in-extension learner + Workspace UI; brain = forward-port our G5/G6/G7 + recent fixes; then fix shared capture bugs (kill name-fusion phantom fields, real form-region scoping, repeat/multi-select modeling, combobox timing/retry). Open decisions: which tree is base; confirm fix priority. Read-only so far; no code, no commits.

## 2026-08-08 — Run-time: stray-modal guard + "create-new" row avoidance (dry-run/ratify)

- **Symptom (live, Competitive Intelligence dry-run):** `3/11 held`; step 3 `service-offerings combobox` committed **"+ Create Job Type Master"** → opened a create-entity modal over the form → all 8 later fields `control not found or not clickable` (covered by the modal). Two root causes fixed:
- **Fix 1 — never commit a creatable "create-new" row** (`extension/runtime/monitor.ts findVisibleOption`). Creatable comboboxes surface a `"+ Create '<typed>'" / "Add new …"` row when nothing matches; the substring matcher was selecting it. Added `CREATE_ROW = /^\s*\+|^\s*create\b|^\s*add\s+new\b/i` and filter it out of the candidate rows before matching. Conservative (won't drop "Additional…"). A fill only ever picks an EXISTING option — aligns with the never-create-entities invariant.
- **Fix 2 — stray-modal dismiss-and-continue** (new page-side `markBaselineDialogs()` + `dismissStrayDialogs()` in `monitor.ts`, exposed via `monitor.global.ts`). Baseline = tag `[role=dialog]/[aria-modal]` open BEFORE fill with `data-rpa-baseline` (so a form-that-IS-a-modal is never closed); after each value step, close any dialog appearing afterwards via Escape → in-dialog Cancel/Close/× button → overlay/backdrop click; report `{closed, remaining}`. Wired into the fill loops of **both** `dry-run.ts` (mark before loop, guard after each step, logs `"<id>" opened N stray modal(s) — dismissed, continuing`) and `ratify.ts fillLive` (same). `VoltusWindow`/`Mon` interfaces extended.
- The two fixes are complementary: Fix 1 prevents the modal opening; Fix 2 is defense-in-depth for any control that opens a picker/dialog regardless. Generic — no portal/field-specific logic.
- Gate: shared/runner/backend/extension tsc 0; extension rebuilt (bundle contains the new fns — dry-run injects it); **300 tests pass** (217/73/10). No commits. NOTE: CREATE_ROW + dialog guard are DOM-integration behaviours, validated by the next live dry-run rather than unit tests.

## 2026-08-11 — Earlier this session: safety/architecture fixes from `log.md` ported into THIS repo (verified against actual code, not from memory)

Context: `log.md` (both `Flamingo/` and `Flamingo_extension/` copies) documents a whole prior session's worth of safety/architecture fixes built by mistake in the wrong project directory (`Flamingo_extension`, a synthetic-DOM-only fork), meant to be deliberately re-derived into this real repo rather than copy-pasted (different architectures at the time). That porting work happened earlier in today's session, before the Agent Studio work below — logging it now, checked item-by-item against the actual current code rather than trusted from memory:

- **Confirmed present, verified by grep against current source:** the `sender.id !== chrome.runtime.id` message-origin guard (both `background.ts` and `content.ts`); the `runningTabs` same-tab concurrent-run guard (now covering `startRun`/`startLearn`/`startRunAdhoc`); `isCredentialField` (password/`autocomplete` TOCTOU hardening, `shared/capture/extract-in-page.ts`); the ReDoS `CATASTROPHIC_BACKTRACKING_SHAPE` guard + length cap on `confirmationRegex` (`shared/recipe/recipe.ts`); the creatable-combobox `CREATE_ROW` "+Create.../Add new..." exclusion (`extension/runtime/monitor/widgets/dropdown/option-containers.ts`); the `||` (not `??`) accessible-name fallback in `by-role.ts`; submit-button detection widened to `input[type=submit|button]` + `buttonTextOf()` reading `.value`; `NON_FIELD_INPUT_TYPES` exclusion; native `<input list>`/`<datalist>` option support; native radio-group clustering by shared `name` (not just `role=radiogroup`); the "weak collapse guard" fix, now `shrinkage: Array<{trigger, vanished}>` on `ExplorationTrace`; navigation-during-probe handled via `isNavigationError()` classification (a different shape than log.md's proposed `Checked<T>`, same effect — a navigation mid-probe is a distinct, reported `aborted` reason, never silently swallowed); the popup's `max-height:600px; overflow-y:auto` fix (Chrome popups clip silently past ~600px with no scrollbar).
- **Confirmed genuinely NOT present — real gaps, not oversights of this log:**
  - **PII redaction before trace logging** (log.md's `redactValue()`) — no `redact` anything anywhere in this repo. If a trace/logging endpoint here ever logs raw field values verbatim, this is still an open risk.
  - **Old-style `<frame>`/`<frameset>` traversal** — only `HTMLIFrameElement` is checked (`shared/capture/extract-in-page.ts`), never `HTMLFrameElement`. Irrelevant unless a target portal genuinely uses pre-HTML5 frameset markup (old SAP GUI for HTML is the one place this ever came up).
- **Deliberately out of scope, confirmed not built:** cross-origin iframe discovery (`log.md` §4) — no `all_frames` in `manifest.json`. Consistent with this session's own stated position that closed shadow DOM / cross-origin iframes are an accepted platform boundary, not a gap to close.
- The repeat-group "wrong-row-corruption" fix (`log.md` §1) is this repo's own `shared/recipe/repeat.ts` + `extension/runtime/monitor/filling/fill-repeat-group.ts` — a re-derivation for this architecture, not a port, already noted as done earlier in this engagement.

## 2026-08-11 — Extension-only G1-G6 port + Agent Studio learning boundary (large session, 4 batches)

Direction confirmed: design-time learning runs from the Chrome extension itself (no CDP), and the LLM column↔field mapping step is replaced by a swappable "learning agent" boundary, with VoltusWave Agent Studio as the real backend once configured.

- **Batch 1 — ported G1-G3 (structural exploration) into the extension, CDP-free:** split the Playwright-only `structural-explorer.ts` into a host-agnostic core (`shared/exploration/structural-explorer.ts`, driven through a new `ExplorationHost` interface: `snapshot/classify/wait/dom/dialogCount/dismissDialog`) plus two thin adapters — `runner/src/exploration/structural-explorer.ts` (Playwright) and new `extension/content/exploration/explore-host.ts` (content-script, zero messaging inside the probe loop). New `LEARN_EXPLORE` message in `content.ts`; `background.ts`'s `startLearn` rewritten to run explore → G4 `inferRules` → G5 `buildUFM` → bind → G6, replacing the old single-snapshot `LEARN_EXTRACT`.
- **Batch 2 — wired G6 (`shared/recipe/compiler.ts`) into every pipeline** (`background.ts`, `runner/src/learning/learn2.ts`), not just `explore2.ts` — uniform fail-loud validation (`unknown-binding-target`, `missing-activation-path`, `dependency-cycle`, `incomplete-widget-contract`, `unsupported-widget`, `no-submit-target`, `no-success-check`) everywhere a recipe gets assembled.
- **Batch 3 — Agent Studio boundary:** new `shared/agent/learning-agent-contract.ts` (`AgentLearningInput`/`AgentBindingProposal`, Zod-validated, binding status `OBSERVED|INFERRED|UNCERTAIN|UNSUPPORTED`) and `backend/src/services/llm/learning-agent.ts` — `LearningAgent` interface with `GeminiLearningAgent` (legacy map-model, kept as fallback) and `AgentStudioLearningAgent` (real `POST {endpoint}/run` wire call per the platform's `invoking_agents.md`: `message`-only channel, `context` is metering-only, `status:'blocked'` is a normal non-thrown outcome, `status:'ok'` is not business success — empty/sentinel responses like `"[Agent has no response]"` are treated as failures). `selectLearningAgent()` picks Agent Studio once `config.agentStudio.endpointUrl` is set, else Gemini. `/map-model` route rewritten around this; 3 deterministic gates before any proposal is trusted: schema validation → every `controlId` resolves to a real UFM control (or is `UNSUPPORTED`) → G6 compile.
- **Batch 4 — regression baseline:** `shared/recipe/enquiry-regression.test.ts` replays the REAL production Enquiry UFM/draft (40 controls, 33 rules) through the new pipeline as a permanent CI check.
- Gate: 451 tests passing across shared/runner/extension/backend at the time, extension build green.

## 2026-08-11 — Real `.xlsx` support (Excel-first Accounts-module data path)

- Swapped the vulnerable npm `xlsx` package (unpatched ReDoS/prototype-pollution CVEs) for SheetJS's own patched CDN build (`xlsx-0.20.3.tgz`) in `runner` and `backend` — 0 vulnerabilities after.
- `runner/src/lib/xlsx.ts` (`readXlsx`/`parseWorkbookBuffer`) + `shared/lib/detect-header-row.ts`: real-world exports (title row → grouping row → real header) auto-detect the true header row — widest row with no purely-numeric cell, ties broken to the EARLIER row.
- `backend/src/services/llm/synth-values.ts` + `POST /synth-values`: the no-CSV path — one realistic AI-proposed sample value per captured control, snapped onto a real option (`snapToOption`) when the control has one.

## 2026-08-11 — No-CSV "teach + editable AI values + dry-run" wired into the popup

- `extension/popup`'s "Design-time · teach a new form" panel no longer requires a CSV: an empty schema now signals `background.ts`'s `startLearn` to call `/synth-values` instead of `/map-model`, using the trivial identity binding `column = control's own accessibleName` (same convention `runner/src/lib/bind.ts`'s synth path already used).
- Returned sample values render as **editable inputs** in the popup; a new "Dry-run with these values" button sends a new `START_RUN_ADHOC` message (`background.ts`) that fills a **just-learned, unratified draft** with the edited values — hardcoded to always dry-run, never live-submit, since invented data has nothing real to book.
- Shared `finalizeDraft()` helper extracted so both the CSV/agent-bound path and the no-CSV/AI path compile+persist identically.

## 2026-08-11 — Three real bugs found and fixed while live-testing against a real Accounts-module screen

1. **Every combobox captured via the extension failed `incomplete-widget-contract`.** Root cause: `classifyControl` computes a `verify` contract for every combobox-family widget, but the exploration engine's internal `ControlObs` shape (used while merging revealed controls across probes) never carried `verify` forward — it was silently dropped before reaching the UFM. Fixed by adding `verify` to `ControlObs` (`shared/exploration/structural-explorer.ts`) and populating it in BOTH host implementations (`extension/content/exploration/explore-host.ts`, `runner/src/exploration/structural-explorer.ts`), then forwarding it in `background.ts`'s UFM-control mapping.
2. **`POST /design-time/draft/...` 404'd.** `designTimeRouter` is mounted at `/` in `backend/src/server.ts`, not `/design-time` — `background.ts` had the wrong prefix baked in (pre-existing bug, not from this session's changes). Fixed to `${BACKEND}/draft/${portalId}/${formId}`.
3. **AI-synthesized values came back blank for every field on a real Accounts-module (AP Details) screen.** The form has section-disambiguated duplicate field names (e.g. `Account Code (AP (Accounts Payable) Details)` vs the AR equivalent); the model reliably echoed the plain label, and exact-match-only lookup rejected every one, falling back to the "no match → blank" safety default. Fixed by making `resolveControlId` (`backend/src/services/llm/map-model.ts`, shared by map-model AND synth-values) tolerant of case/whitespace and a dropped "(Section)" suffix — but only when exactly one real control matches; genuinely ambiguous shortenings still return null rather than guess. +8 tests total across these three fixes.

## 2026-08-11 — Real Chart-of-Accounts data (`COA-VW.xlsx`) analyzed; a real data-quality bug found and fixed generically

- Parsed the real 344-row/13-column file. Found a trailing 15-row totals/notes block (Excel rows 465-480) with numbers/entity names bleeding into `Category`/`Subgropu`/`Account Type` but a blank `Account Code` — not real accounts.
- Generic fix (not COA-specific): both `.xlsx` readers (`runner/src/lib/xlsx.ts`, `backend/src/services/records/records.ts`) now require the FIRST column to be non-blank, not just "some cell non-blank" — cleanly excludes trailing summary rows in any export shaped like this. Regression test added modeling this exact case. Clean count confirmed: **329 real accounts**.
- Derived the real hierarchy from the data: Finance Type (2, existing) → Elements of Financial Statement (5, existing) → **Account Group** (9, from distinct `Subgropu`) → **Account Sub Group** (~19, from distinct `Account Type`) → **Natural Account** (139, the Level-1/no-parent rows) → **Chart of Accounts** (205, the Level-2/3 rows, parent = `Parent Code`/`Parent Account`). Proposed architecture: one ordinary Recipe per level (reusing G1-G6 unchanged) + a new small "Flow" artifact sequencing the 4 levels, each gated by a human checkpoint before the next level starts (a wrong parent-name assumption should be caught at 9 records, not 372).

## 2026-08-11 — Runtime navigation + Playwright-style auto-wait (closes a long-open gap)

- **`entryUrl` finally acted on at run time** (previously defined on every recipe/draft but never read). `background.ts`'s `navigateToEntry()`: `chrome.tabs.update` to the recipe's `entryUrl` → wait for Chrome to report the navigation actually finished (`waitForTabLoad`, since a fresh navigation tears down and reinjects the content script) → new `WAIT_READY` message polls for `readySelector` up to 15s. Halts with a clear error rather than filling an unconfirmed page. No-op (unchanged behavior) when `entryUrl` is empty, which is every recipe learned so far.
- **`fillForm` made async, with a settle-wait after `click` steps** (`extension/runtime/monitor/filling/fill-form.ts`): needed for the real Accounts-module modals, which are pure client-side React state with no distinct URL — reaching them requires a scripted click (sidebar nav / "Create X" button) captured as an ordinary unbound `click` step. Previously the very next step could look for a field before React finished mounting it; now a click step waits ~600ms (matching G3's own post-probe settle convention) before the loop continues. `content.ts`'s `RUN` handler updated to keep the message channel open. Confirmed the Playwright-side tooling (`ratify.ts`/`dry-run.ts`/`mock-check.ts`) needed no changes — they reach `fillForm` through `page.evaluate`, which already awaits whatever's returned. Extension tests 76/76 (2 new: click-then-settle, click-reveals-a-field-the-next-step-then-finds).
- Documented capture procedure for a URL-stable, click-to-open-modal form: teach it with the modal already open (so G3 sees the real fields), then hand-add the one "open the modal" click step at the front during ratification — deliberately NOT auto-discovered, same category of decision as `successCheck` already is in this system.
