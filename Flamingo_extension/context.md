# Continuation Context — Voltus Freight RPA (read this first on the laptop)

_Last updated: 2026-08-08. This file exists so I can resume the Claude Code chat on
another machine without losing the thread. It is a snapshot of WHERE WE ARE and WHY._

## What this project is
An **MV3 Chrome extension** (+ Node/Express backend + shared TS logic + a CDP runner
kept for reference) that automates data entry into **login-gated logistics portals**
(Voltus Freight / Flamingo). The extension runs **inside the operator's own
authenticated Chrome tab** — it *is* the logged-in session (no Playwright/CDP attach,
no separate browser, no login automation). The operator logs in manually, leaves the
tab open, and the extension does design-time learning in that tab.

Three planes from the design doc (`docs/design/RPA-Design.docx`):
1. **Design-time learner** — BUILT, owned by the extension.
2. **Run-time monitor / replay** — BUILT (fills via synthetic events; never uses chrome.debugger).
3. **Self-healing** — NOT BUILT (this is the main remaining gap).

## Core invariants (do not violate)
- The learner **never auto-commits**. It produces a **proposal queued for human
  ratification**; only a human ratify turns it into a versioned live recipe. This is
  the Human-in-the-Loop (HIL) gate.
- **Nothing is ever submitted** during learning or dry-run.
- All AI is **AI-first with a deterministic fallback**, model key held server-side,
  never called "naked" from the client. Model is currently **Gemini
  (`gemini-3.1-flash-lite`)**, isolated in `backend/src/services/model.ts` — swapping
  to Claude is a one-file change. Design says Claude; we use Gemini for now.

## Architecture / where things live
- `extension/src/learn/orchestrator.ts` — THE learn pipeline: capture → explore →
  bind → AI value-gen → dry-run (never submits) → POST proposal. Also `dryFillDraft`,
  `exploreReveals`, `collectTriggers`, `makeTracer`.
- `extension/src/learn/capture.ts` — in-page DOM capture + `discoverTriggers` (reveal
  affordance discovery: +/Add, toggles, AND a generic safe-button probe).
- `extension/src/runtime/monitor.ts` — the in-page driver: locator resolution
  (`getByLabel`, `getByLabelNth`, `getByRole`, css), option picking
  (`pickFirstOption`, `findVisibleOption` with a STRUCTURAL fallback for
  unknown-markup dropdown panels), `dismissOverlays`, `dialogCount`,
  `closeStrayDialog(protectSelector)`, synthetic input.
- `extension/src/messaging/dom-bridge.ts` — background↔content messaging; every call
  reads `chrome.runtime.lastError` so a navigated tab doesn't spam the console.
- `extension/src/background.ts` — service worker orchestrator; messages: START_LEARN
  (hint, missed, priorResults, deepExplore), GET_LEARN_STATUS, STOP, DRY_RUN,
  PROPOSAL_FIELDS, LIST_PROPOSALS, START_RUN, etc. Holds per-tab **cancel tokens**.
- `extension/src/ui/learn.ts` + `learn.html` — the Learning Workspace side panel
  (hint box, Stop button, editable dry-run values, re-learn, ratify).
- `extension/src/ui/review.ts` + `review.html` — proposal review/ratify dashboard.
- `backend/src/services/` — `model.ts` (askModel + AI_DEBUG full prompt/response
  logging), `map-model.ts`, `explore-suggest.ts`, `classify-widget.ts`,
  `strategy-overrides.ts`, `sample-values.ts`, `proposal-store.ts`, `record-schema.ts`.
- `backend/src/routes/design-time.ts` — AI routes + `/trace` (whole-flow evidence log)
  + `/learn-report`.
- `shared/` — `recipe.ts` (Zod contract), `form-model.ts` (Activation/activationPath),
  `coverage.ts` (assembleSteps, dedupe, toposort), `locator-ladder.ts`,
  `widget-strategies.ts` (combobox/fill/select-by-click strategies + broadenQueries),
  `self-schema.ts` (slugField, CSV-free binding).

## Run / test / build
- Backend: `cd backend && npm start` (listens on http://localhost:4000; needs
  `backend/.env` with `GEMINI_API_KEY` for the AI path; deterministic fallback if absent).
- Extension: `cd extension && node build.mjs` → `dist/` (6 bundles: background,
  content, ui/popup, ui/review, ui/learn, runtime/monitor.global). Load `extension/`
  as an unpacked extension in chrome://extensions.
- Type-check all: `for d in shared backend extension runner; do (cd $d && npx tsc --noEmit); done`
- Tests: `cd runner && npx vitest run` (196), `cd shared && npx vitest run` (10).
- **Iterate loop we use:** reload backend + reload extension + refresh the form tab →
  learn on a real form → paste the backend `[trace …]` output → debug from evidence.

## The debugging method (important)
Everything is **evidence-based via the `/trace` endpoint**. The backend console prints
a sequenced flow trace (START → CAPTURE with every control → BIND coverage → per dry-run
field: value/locator/resolved/held-or-MISS+reason → DONE) plus **full AI prompt/response**
blocks (unless `AI_DEBUG=0`). We fix bugs by reading the real trace the user pastes.

## What we fixed this session (2026-08-08) — see Task.md for the dated log
1. Whole-flow evidence tracing (`/trace` + `makeTracer`).
2. Duplicate locators → `getByLabelNth:<label>|k` disambiguation (proven fix).
3. Async dropdowns: STRUCTURAL option-panel detection (shape not class) so a visible
   suggestion actually gets selected; `broadenQueries` fallback; snap to real options.
4. `strategy-overrides` GUARD: never flip a plain text/number field to a dropdown
   action without real dropdown evidence (a vague hint had been breaking working fields).
5. Button-group MIS-CLUSTERING fix: exclude dropdown triggers / action buttons from
   segmented-option clustering (the SAP "Add SAP System" stuck-dropdown cascade).
6. Constrained inputs (number/date/…): fill whole value once — no char-by-char
   "cannot be parsed" spam; fields actually fill now.
7. Silenced `Unchecked runtime.lastError` noise.
8. STOP button — cooperative cancellation checked between every step (learn AND dry-run).
9. Editable dry-run values now PERSIST per proposal (shows what worked, not new AI guesses).
10. Value editor layout fix (stacked labels+inputs; was squeezing inputs to 0-width).
11. Never auto-pick "+ Create / + Add New" creatable rows (opened creation dialogs).
12. Stray creation dialog → close it and CONTINUE (protecting the form's own dialog).
13. "+ button reveals fields": robust discovery (icon-only +, role=button, links) with
    stable replay locators.
14. Generic button probe: click EVERY safe non-destructive button to find custom
    reveal buttons — BUT scoped to the form region, EXCLUDING app nav/header/sidebar
    (the "Home" button was navigating away and closing the form).
15. Form-collapse DETECTION: if a probe makes the control set collapse, STOP and report
    exactly which probe/button did it (panel + trace), never silently.
16. Re-learn now sends the AI the previous run's PER-FIELD outcome (held/missed+reason)
    so hint-driven changes target only the failures and keep what worked.

## Known-good real-world results
- AR/AP form (14 fields): **14/14 held** when operator typed real values for the 2 async
  searchable dropdowns via the editable dry-run (e.g. "Sudeeksha", "Sasi Paul").
- SAP "Add SAP System" (10 fields): **10/10 held** after mis-clustering fix.
- Competitive Intelligence (11 fields): **9/11**, only the 2 genuine async port fields
  (Origin/Destination) need a real typed term.

## Open gaps / next steps (honest)
- **Self-healing plane is NOT built.** HIL for LEARNING is done; HIL for HEALING needs
  the healing plane (detect drift → propose fix → human approves → re-version). The
  proposal→ratify machinery already built is the gate a healing loop would reuse.
- Async server-search fields (ports, people): a fabricated value legitimately returns
  nothing; the reliable path is the operator typing a real term in the editable dry-run.
  Structural detection makes that selection land.
- Minor: F6 widget-probe once adopted a stray "Close" element as an option for
  Destination — tighten option-observation (low priority).
- Model is Gemini, not Claude (swap = `backend/src/services/model.ts`).
- CEO thread (2026-08-08) asked: manual login then attach ✓, use existing browser ✓,
  Claude for recipe+healing via our agent (recipe ✓ via our services / healing ✗),
  auto-heal on UI change with HIL config (not built). A reply to that thread is still
  pending if the user wants one.

## Git state
- **Fresh repo** as of 2026-08-08. Old history (github.com/subhani701/Flamingo.git) was
  detached; local `.git` re-initialized, branch `main`, **no remote yet**, one initial
  commit. Secrets (`backend/.env`, `*.authx`) gitignored and verified excluded.
- To connect a new GitHub repo: `git remote add origin <url>` then `git push -u origin main`.
