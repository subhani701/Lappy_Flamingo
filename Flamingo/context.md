# context.md — session handoff

> Written 2026-07-28 to resume this conversation on another machine.
> Everything below was verified against the **code**, not the docs. Where a doc is
> cited it is quoted, because one of this session's findings is that the code and
> `RPA-Design.docx` disagree in two specific places.

---

## 1. What the project is

A **portal RPA system for Voltus Freight**: it fills data-entry forms on login-gated
freight/logistics portals (`automation.voltusfreight.net`, CALOGI) from CSV records,
driving the *real* browser the human is already logged into.

The reason every decision here is a safety decision: these portals have **no API and
no test mode**. A submitted record is real and binding, and the only undo is the
portal's own cancel process.

**Three planes**, with a versioned JSON **recipe** as the contract between them:

| Plane | Role | AI? | State |
|---|---|---|---|
| Design-time learner | Explore a form, bind columns → controls, emit a recipe | Yes, narrowly | Strong; the bulk of the work |
| Run-time monitor | Replay the recipe to fill + submit | **Zero AI** | Working on the live portal |
| Self-healing fixer | Repair a recipe when the portal drifts | Planned | **Stub only** — fails loud, never pretends |

Guiding principle, visible everywhere in the code: *deterministic-first, AI only where
semantics genuinely require it, human ratifies before anything is trusted.*

---

## 2. Repo layout (current — post-restructure)

The tree was reorganised into responsibility-based folders. **Flat files like
`shared/recipe.ts` and `runner/src/dry-run.ts` no longer exist** — see §7.

```
shared/                        the contract + all pure, testable logic
  recipe/    recipe.ts (Zod contract) · compiler.ts (G6) · locator-ladder.ts · repeat.ts
  model/     form-state.ts (G1) · form-model.ts · name-resolver.ts
             unified-form-model.ts (G5, the IR) · widget-contract.ts (F6)
  exploration/ policy.ts (G2) · rule-inference.ts (G4) · coverage.ts
  runtime/   widget-strategies.ts · success-check.ts · draft-success-check.ts · verify.ts

runner/src/                    developer tooling over CDP (never ships to operators)
  capture/     extract.ts · capture.ts · capture-model.ts · inspect.ts · trusted-input.ts
  exploration/ structural-explorer.ts (G3) · widget-learning.ts (P1) · probe-widget(s).ts
  learning/    learn.ts (v1) · learn2.ts (v2)
  dry-run/     dry-run.ts
  ratify/      ratify.ts · recipe-store.ts
  lib/         csv.ts · bind.ts · artifacts.ts · normalize.ts · portal-paths.ts
  cli/         explore2.ts · trace.ts
  mock/        mock-cdp-check.ts · mock-check.ts

backend/src/                   Express on :4000 — the brain and the key-holder
  routes/    design-time.ts · runtime.ts · healing.ts (stub)
  services/  llm/{model,map-fields,map-model,synth-values}.ts
             recipe-store.ts · records/records.ts · validation/validate.ts
  lib/       config.ts · http.ts · logger.ts

extension/                     the MV3 operator vehicle
  background.ts · content/content.ts · popup/popup.ts
  runtime/monitor.ts · monitor.global.ts · trusted-input.ts

portals/<portalId>/            per-portal artifacts
  data/ fixtures/ drafts/ recipes/ captures/ graphs/ ufm/ bindings/ reports/ traces/

mock/                          fake CALOGI portal for offline testing
```

---

## 3. The recipe contract

`shared/recipe/recipe.ts`, defined once in Zod so the validator and the TS types can
never drift. A recipe = `readySelector` + ordered `steps` + `submit` + `successCheck`
+ `healingPolicy`.

Safety is enforced by the **type system**, not by convention:

- `submit.idempotent: z.literal(false)` — a recipe claiming a repeatable submit does not parse.
- `healingPolicy.neverAutoHeal` must contain `"submit"` (schema refinement).
- Duplicate primary locators across steps are a schema error (the POL/POD collision bug).
- `combobox` steps must carry a `verify` block — **a typed query is not a selection**.

Each step declares:
- `action`: `fill | select | check | click | combobox | select-by-click`
- `inputTier`: `dom | native | cdp` — **decided at learn time, replayed unchanged.**
  No runtime escalation, because then production would silently differ from the
  dry-run that approved it.
- `verify`: `{readBack, match, normalize}` — `normalize:'digits'` handles masked
  phone fields.

---

## 4. Design-time pipeline

**v1** (`learning/learn.ts`): aria snapshot → normalize → LLM drafts the whole recipe →
three gates (structural Zod / bindings exist / submit must be a real captured button).

**v2 + the G-series Form Compiler** is the real engine. The model's job is deliberately
shrunk to *binding only*; everything else is deterministic:

```
G1  form-state.ts        canonical structural hash + diff.
                         Values/text/framework-ids/animation classes excluded BY
                         CONSTRUCTION, so "port=Mumbai" and "port=Chennai" are ONE
                         state and a React re-render is not a transition. This is
                         what stops state-space explosion.
G2  policy.ts            classify each control, then explore by policy:
                         small-finite → every value; large-finite → cluster by effect;
                         async-search → don't enumerate, learn the widget contract.
G3  structural-explorer  single-hop: apply → wait for stability → diff → score impact
                         → REVERT and PROVE restoration by hash equality. If it can't
                         revert, that branch STOPS rather than continue on a dirty form.
G4  rule-inference.ts    trace → IF/THEN rule model with evidence + confidence +
                         contradictions. Pure, no LLM.
G5  unified-form-model   the IR: union of all controls across all states, each tagged
                         with when it's present, what its options derive from, and what
                         it must be filled after.
G6  compiler.ts          lowers UFM + bindings → validated flat recipe. FAILS LOUD:
                         unknown-binding-target, missing-activation-path,
                         dependency-cycle, incomplete-widget-contract, unsupported-widget.
F6  widget-contract.ts   derives a stable optionContainer/optionRow selector + commit
                         mechanism from a live probe — so runtime follows a learned
                         contract instead of a hardcoded container list.
```

Supporting pieces: `name-resolver.ts` fuses ~11 name sources into one confidence-ranked
name and rejects generics ("Dropdown"); `locator-ladder.ts` emits primary + fallbacks
calibrated to what the runtime resolver actually resolves (this replaced a rule that
emitted the invalid, non-unique `getByRole:input` and collapsed six fields onto one
locator); `coverage.ts` proves every CSV column is mapped, pending, or
unmatched-with-reason — a silent drop fails the build.

Then the gates: **`dryrun`** (read-only probe + fill + post-settle read-back, never
submits) → **`ratify`** (human gate: fills live, shows ✓/~/✗ per field, **hard-blocks
if any required step didn't verify against the row**, mandatory submit confirmation,
prints the whole recipe before commit).

---

## 5. Run-time plane

```
popup → START_RUN → background fetches recipe + record from :4000
      → chrome.storage.session (survives service-worker restart)
      → sendToTab 'RUN'  → content.ts → monitor.fillForm  (select/check/click only)
      → per value step:  messagingDomBridge + synthetic input tier
      → result.ok = every step verified
      → submit ONLY if live-armed AND result.ok
```

`extension/runtime/monitor.ts` is pure DOM, no framework, and every rule in it came from
a real failure:

- **Dialog scoping** via `getClientRects()` — modals are `position:fixed`, so
  `offsetParent` is always null.
- **Option-container scoping** — dropdown matches confined to open listboxes/poppers,
  never the page. This was the proven root cause of a run loading the wrong existing record.
- **`controlPoint`** — `elementFromPoint` must confirm the click lands on the control,
  so a coordinate click can never hit Save.
- **`submitPoint`** — reimplements Playwright's actionability checks
  (attached/visible/stable-across-two-frames/enabled/receives-events); polled up to 30s.
  Returning `null` means the locator is gone → **HALT**, never healed.
- **Proximity/tail-match label resolution** — this React portal ships labels with no
  `for`, no `id`, no aria.

---

## 6. The CDP-vs-extension question (main topic of this session)

**Question asked:** per the design doc, is trusted input what the extension needs to execute?

**Answer: no — the doc says the opposite, and never mentions trusted input at all.**

I extracted and grepped the whole of `RPA-Design.docx` for
`trusted / isTrusted / debugger / dispatch / synthetic`. The only hit for "trusted" is
"trusted developer machines". The doc's position is about *delivery vehicles*:

> **§9.1** "No debug port required — this is why the extension, not CDP, is the
> operator-facing vehicle."

> **§6.4** "An open `--remote-debugging-port` lets ANY local process drive the
> browser… This is why CDP is our developer/onboarding tool; the browser extension
> (§9) is what ships to operators, because it needs no debug port."

> **§9** "Two delivery vehicles share the three-plane logic. **Pick per audience; they
> are not mutually exclusive.**"

### Where trusted input came from

Not the doc — an **empirical discovery**: this React portal's server-backed comboboxes
only run their search on `isTrusted: true` keystrokes, so a native-setter `.value`
write does nothing. Proven offline by `runner/src/mock/mock-cdp-check.ts`, which asserts
*both* halves (naive fill rejected; trusted path commits).

Sequence: doc assumed content-script filling → reality showed widgets are
`isTrusted`-gated → extension temporarily grew `chrome.debugger` → **and that was
reverted.**

### Current state matches the doc

- `extension/runtime/trusted-input.ts` records that `debuggerTrustedInput` was removed
  once the synthetic tier was proven on the live portal.
- `manifest.json` requests only `["storage", "tabs"]`.
- `background.ts` passes `inputFor(step, null, dom)` — no trusted transport at all.
- Synthetic tier lives in `monitor.ts`: full pointer+mouse twin sequences,
  `button:0`/`pointerId`/`isPrimary` for Radix, `keyCode`/`which` for legacy branches,
  values through the prototype's native setter so React's tracker registers,
  `beforeinput` honored so `preventDefault()` suppresses a character like a real key.

### The hard limit to remember

A content script can **never** produce `isTrusted: true`. That's a browser guarantee,
not a gap to engineer around (stated explicitly in `monitor.ts`). So extension-only
means synthetic input permanently. It works *for portals whose widgets accept synthetic
input* — a per-portal empirical fact, which is exactly what the dry-run measures:
`dry-run.ts` only opens a CDP session if a step declares `inputTier:'cdp'`, so
otherwise the dry-run runs at precisely a content script's power.

`inputFor()` **throws** on `inputTier:'cdp'`, so a recipe needing trusted input is
dry-runnable but **not operator-runnable**. Verified: no recipe or draft currently
declares `cdp`, so the tree is consistent. A future learn run stamping `cdp` would
dry-run fine and then fail at operator start-up.

Technicality worth keeping straight: `chrome.debugger` is *not*
`--remote-debugging-port`. An extension attaching in-process needs no open port, so the
debugger route didn't literally violate §6.4's wording — but it forces `"debugger"` as a
**required** MV3 permission (MV3 forbids it as optional) and shows the "being debugged"
banner. Removing it is more doc-faithful *and* proved sufficient live.

### "Extension only — is that okay?"

- **Operator plane, no debug port:** yes, correct by design, and where this repo landed.
- **Whole system as just an extension:** pushes back. The runner holds the verification
  gates, and dropping it drops all of these:

| Gate | Where | Prevents |
|---|---|---|
| Read-only locator probe | `probeRecipe` via `dry-run` | A "submit" that is really the nav logo — exposed without clicking |
| Dry-fill + post-settle read-back | `dry-run` | A fill the DOM accepted but React reverted |
| Human ratification | `ratify` | Committing a recipe no human reviewed |
| Divergence trace | `cli/trace.ts` | Root-caused the wrong-record bug with screenshots + `backendNodeId` deltas |
| isTrusted proof | `mock/mock-cdp-check.ts` | Guessing which tier a widget needs |
| Dry-run canary | doc §9.2, §7.3 Layer 3 | Meeting portal drift for the first time in production |

**Four questions to ask of any extension-only build:** (1) is there a review step
before a recipe drives a real submit? (2) is there a fill-and-stop dry-run mode?
(3) does submit require every field's read-back to have *verified against the row's
value* — not merely "field is non-empty"? (4) is submit non-idempotent and never
retried? If those hold, extension-only is fine and doc-faithful.

---

## 7. Two doc deltas found

1. **§9.1 login gate is not implemented.** The doc requires *"nothing runs until the
   operator signs into our system, so every run is attributable."* `popup/popup.ts` has
   no auth — it goes straight to record selection. **Attributability is currently absent.**
2. **§10.1 specifies Claude (Sonnet class); the code uses Gemini.**
   `services/llm/model.ts` acknowledges this, and the provider is isolated to that one
   file plus `config.model` — a deliberate, contained substitution rather than drift.

---

## 8. Verified state (measured this session, not assumed)

- `tsc --noEmit` **clean in all four packages** (shared, runner, backend, extension).
- **300 tests pass**: shared 217 (16 files), runner 73 (7 files), backend 10 (2 files).
- `suspect` recipe v1 committed; internally consistent with the synthetic-only operator.
- No stale `inputTier:'cdp'` anywhere in `portals/`.

### A caution about this session's exploration

The working tree was **being actively restructured while I was reading it**. Several
early reads returned stale content (I described `shared/recipe.ts` before noticing
`select-by-click` was already in `ACTIONS`, and `background.ts` before noticing
`debuggerTrustedInput` was gone). Findings in §6 and §8 were re-verified against the
post-restructure tree; the §2 layout is current. If something below reads oddly, prefer
the code.

---

## 9. Known gaps / next steps

1. **Enquiry coverage** — 47 CSV columns, draft maps ~22. Coverage threshold is 0.95,
   so it fails the gate. Conditional columns (Hazardous/IMO/UN, temperature, humidity)
   depend on exploration depth.
2. **`explore.ts` trigger discovery is a hardcoded portal-specific regex**
   (`/hazard|perishable|oversized|temperature/i`) — contrary to the
   generalize-don't-special-case intent. The G-series explorer is the general
   replacement; this is the older path.
3. **`date-picker` / `file-upload`** classify `supported: false` → land in `pending`.
4. **`successCheck` is a placeholder** (`.+` / `css:body` / no error markers) — a submit
   cannot yet be *proven* successful. Doc §10.2 flags "silent acceptance-with-error" as
   the nastiest failure mode.
5. **Self-healing plane**: route stub only (`routes/healing.ts`).
6. **Production safety controls not built**: kill-switch, rate-limit, shadow mode
   (doc §7.4, §9.3).
7. **Artifact persistence**: engine computes most of the pipeline but persists only
   3 of 11 canonical artifacts. Stated plan is correctness first, then freeze artifacts.
8. **Two learners coexist** (`learn.ts` v1, `learn2.ts` v2) — v1 not yet retired.

---

## 10. How to run it

```bash
# backend (needs backend/.env with GEMINI_API_KEY — git-ignored, never commit)
cd backend && npm start                       # :4000

# Chrome for the runner: dedicated profile, debug port, log in by hand
chrome --remote-debugging-port=9222 --user-data-dir="$HOME/chrome-automation"

# design-time (runner)
npm run capture   -- <portalId> <formId>
npm run model     -- <portalId> <formId>      # classify only, no LLM
npm run explore2  -- <portalId> <formId>      # G3 structural exploration
npm run probe     -- <portalId> <formId>      # F6 widget contracts
npm run learn2    -- <portalId> <formId> [csv]
npm run dryrun    -- <portalId> <formId> [csv]   # never submits
npm run ratify    -- <portalId> <formId> [csv]   # human gate → recipes/<form>.json
npm run trace     -- ...                          # instrumented divergence trace

# offline proofs
npm run check:cdp                             # isTrusted gate + CDP tier
npm run check:mock

# extension
cd extension && npm run build                 # → dist/, load unpacked in Chrome

# health
npm run check                                 # tsc --noEmit, per package
npm test                                      # vitest, per package
```

Portals in play: `automation-voltusfreight-net` (forms `suspect`, `enquiry`), `calogi`
(`booking`), `localhost` (mock).

---

## 11. Where we left off

The last thing discussed was whether an extension-only build is acceptable, and my
offer to **sketch what it would take to move the probe/dry-run/ratify gates into the
extension** so extension-only keeps its safety properties. That offer is open and is
the natural next thread.

Also unresolved from earlier in the session: you said *"it is messed, we need to fix
it"* and I asked what specifically — build and tests are green, so it wasn't breakage.
Given what §8 revealed, the likeliest referent was the in-flight restructure. Worth
confirming before acting.
