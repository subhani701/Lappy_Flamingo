# Voltus Freight RPA — Worklog

A feature-by-feature record of what has been built. For the detailed engineering
journal (every issue, root cause, and fix), see [`Task.md`](./Task.md).

**What the system is.** A browser-extension + CDP-runner that automates data entry
into login-gated freight/logistics portals. It follows `RPA-Design.docx` and has
three planes (§2):

1. **Design-time learner** — watches a person fill a form once, uses AI to propose
   field→data bindings, and produces a versioned JSON **recipe**.
2. **Run-time monitor** — pure DOM, **zero AI**; replays the recipe to fill forms.
3. **Self-healing fixer** — repairs a broken recipe when a portal changes *(not yet built)*.

The **recipe** (a validated JSON file) is the contract between the planes.
Guiding principle: *deterministic-first, AI-only-on-failure; the human ratifies
before anything is trusted.*

---

## Status — as of 2026-07-27

| Area | State |
|---|---|
| Design-time learner (§4.1 steps 1–5) | ✅ Complete, end-to-end on the live New Suspect form |
| Recipe v1 (New Suspect) | ✅ Committed, human-ratified, schema-valid |
| Run-time extension (real portal) | ✅ **First live in-browser run: all 9 fields filled (dry run)** |
| Operator popup UI | ✅ Redesigned (light/dark, safety-forward) |
| Self-healing plane (§6) | ⬜ Not started |
| Latest commit | `414a2c3` |

---

## Features delivered

### 1 · Recipe contract (the spec both planes obey)
The versioned JSON schema every recipe is validated against — the single source of
truth shared by learner, runner, and extension.
- Steps with `action` (fill / combobox / select / check / submit), locator + fallbacks,
  `bindsTo` (data column), `required`, `idempotent`.
- **Capability ladder** per step: `inputTier` = `dom` → `native` → `cdp` (trusted),
  decided at learn time, never escalated at run time.
- **Read-back `verify`** contract: `readBack` (value/text), `match` (exact/contains/prefix),
  `normalize` (none/digits) — so a fill is only "done" when the control actually holds it.
- `submit`, `successCheck` (§5.2), and `healingPolicy` blocks.
- Files: `shared/recipe.ts` (Zod).

### 2 · Design-time learner — the five steps (§4.1)
| Step | Feature | Status |
|---|---|---|
| 1 | Attended exploration — watch a real person fill the form | ✅ |
| 2 | Structured snapshot — scope capture, label↔control pairing, submit candidates | ✅ |
| 3 | LLM bindings — map form fields onto CSV columns (Gemini) | ✅ |
| 3b | Custom widgets captured as typed strategy steps (combobox, type-and-enter) | ✅ |
| 4 | Dry-run validation against the live form | ✅ |
| 5 | Human ratification + versioned recipe commit | ✅ |

- **Proximity/tail-match locator resolver** for a React app with no `id`/`name`/`for`
  (resolves labels to their nearest control).
- Files: `backend/src/services/map-fields.ts`, `runner/src/learn*.ts`, `backend/src/routes/design-time.ts`.

### 3 · Shared widget-interaction strategies (transport-agnostic)
The one place the "how to drive a control" logic lives — used identically by the
CDP runner (Playwright) and the extension (`chrome.debugger`): *tested path = shipped path.*
- `runComboboxStrategy` — open → (trusted) type → pick a **real option element** →
  read-back verify; never Escape (would close the dialog); requires an actual option click.
- `runFillStrategy` — focus-in-scope guard → clear → trusted type → optional Enter
  (`type-and-enter` for creatable autocompletes) → verify.
- `verifyMatch` — honours each step's `verify` contract, incl. `normalize:'digits'` for masks.
- Files: `shared/widget-strategies.ts`.

### 4 · Trusted input via CDP (the reason dropdowns work)
Server-backed React dropdowns only respond to **trusted** keystrokes (`isTrusted:true`);
synthetic DOM events don't trigger their search. Delivered through the SAME CDP commands
on both transports.
- Runner: Playwright `Input.dispatch*` (`runner/src/trusted-input.ts`).
- Extension: `chrome.debugger` `Input.dispatch*` (`extension/trusted-input.ts`).
- **`controlPoint` guard** — `elementFromPoint` confirms a click lands on the control,
  never a stray button (e.g. Save).
- Element-based `clickOption` (race-free) instead of coordinate clicks.
- Offline proof: `npm run check:cdp` — the isTrusted gate holds, the CDP tier commits.

### 5 · Pure-DOM run-time monitor (zero AI)
The read-only, deterministic engine that both the runner injects and the extension ships.
- `probeRecipe` (read-only locator resolution — a wrong submit is exposed, never clicked),
  `fillForm`, `submitRecipe`, `checkSuccess`, and the DomBridge helpers.
- **Dialog scoping** via `getClientRects()` (offsetParent is null for fixed modals).
- **Option-container scoping** — dropdown option matching is confined to open listboxes/
  poppers, never the whole page (this was the fix for the form loading a wrong record).
- Files: `extension/monitor.ts` (+ `monitor.global.ts`).

### 6 · Dry-run validation tool (`npm run dryrun`)
Attaches to the developer's logged-in Chrome over CDP, injects the real monitor, probes
every locator read-only, dry-fills the form from a CSV row, then **reads back after the
form settles** (a fill ≠ a commit). Never submits.
- Files: `runner/src/dry-run.ts`.

### 7 · Instrumented trace tool (`npm run trace`)
Built to answer "prove it, no guesses": a trace id, before/after every step logging
URL, active dialog/headings, focused element, the target's box + `backendNodeId`,
DOM mutations, and a screenshot — with a **divergence detector** that stops at the first
real deviation. Used to prove (not assume) the wrong-record root cause.
- Files: `runner/src/trace.ts`; artifacts under `portals/<portal>/traces/` (gitignored).

### 8 · Human ratification with a gated commit (`npm run ratify`)
The "human decides" gate that produces recipe v1.
- Fills the live form so the operator watches, reads back what held (per-field ✓/✗).
- Interactive review: drop/rebind steps, **mandatory submit confirmation**, successCheck.
- **Commit gates** (hardened after a corruption slipped through once): prompt info folded
  into each question (no input-race), **every answer echoed back**, and a **final
  full-recipe review** that flags semantic garbage the schema can't — commit needs an
  explicit `y`.
- Files: `runner/src/ratify.ts`.

### 9 · Recipe v1 — New Suspect (committed)
The first human-ratified contract. 9 fields fill and hold on the live form; the form
stays "New Suspect"; nothing is submitted.
- Handles a **creatable autocomplete** (Organization Name, `type-and-enter`, filled last
  so nothing steals its focus), **CDP comboboxes** (Industry, Source), a **conditional
  field** (External Person appears only when Source = External), and a **masked phone**
  (`verify.normalize:'digits'`).
- File: `portals/automation-voltusfreight-net/recipes/suspect.json`.

### 10 · Backend — recipe store + portal/form-aware records (§9.3–§9.4)
The only component that touches recipe files and record data.
- **Recipe store**: reads/validates `portals/<portal>/recipes/<form>.json`; path-guarded.
- **Records service**: reads `portals/<portal>/data/*.csv` and offers a form **only rows
  it can actually fill** — a CSV is compatible only if its columns cover every field the
  recipe binds (so New Suspect never gets an Enquiry row). Stable recordIds, human labels.
- Routes: `GET /records/:portalId/:formId[/:recordId]`, `GET /recipes/:portalId/:formId`.
- Files: `backend/src/services/{recipe-store,records}.ts`, `backend/src/routes/*`.

### 11 · Chrome extension — the operator plane (§9.1)
The run-time monitor as a real MV3 extension for the logged-in browser.
- **Background service worker** — orchestrates a run, fetches recipe+record, drives
  comboboxes via `chrome.debugger` trusted input, submits ONLY when armed AND every field
  committed, and survives worker restarts via `chrome.storage.session`.
- **Content script** — owns the DOM; runs the shared monitor; exposes the DomBridge.
- **Manifest** — wired for `automation.voltusfreight.net`; `debugger` as a required
  permission (MV3 forbids it as optional).
- Files: `extension/{background,content,manifest,trusted-input}.*`.

### 12 · Operator popup — the control & reporting surface (§9.1)
A person picks a record and presses one button; nothing runs on its own; results show here.
- **Stellar UI redesign**: brand header with a live connection pill, portal/form context
  card, record picker with an availability count, a **safety-forward mode control**
  (Dry run = green default, Live = red *armed* with a rewritten warning), a bold primary
  action, and a result panel with a pass/total stat and a per-field read-back list.
- **Light AND dark themes**; accessible focus rings; XSS-safe rendering.
- **Robustness**: an 8-second `send()` timeout, surfaced `lastError`, a `start()` catch,
  and an actionable "Backend not reachable on :4000" message — the popup can never spin
  silently.
- Files: `extension/popup.{html,ts}`.

---

## Verification evidence (what's proven, not assumed)
- **Dry-run 9/9** on the live New Suspect form; form stays "New Suspect"; nothing submitted.
- **Wrong-record root cause** proven with an instrumented trace (backendNodeId change +
  before/after screenshots) and fixed by option-container scoping.
- **Ratify gates** proven: the exact values that corrupted a commit now trip the guard;
  clean values pass.
- **Records endpoint** verified live: New Suspect is offered only its compatible CSV row;
  Enquiry rows do not leak. Recipe v1 served correctly.
- **Safety invariant**: a dry-run has no submit path; all clicks are element-guarded.

## Open items
- ✅ ~~First real in-browser extension run~~ — **done 2026-07-27**: all 9 fields filled on
  the live New Suspect form via the extension (dry run, nothing submitted).
- **Live submit** end-to-end (arm Live → Fill and submit → confirmation) — not yet run.
- **successCheck** refinement from the real confirmation page (§5.2).
- **`entryUrl`** currently empty (non-blocking — operator runs on the already-open form).
- **Self-healing plane** (§6).
- **jsdom unit tests** for the monitor.

---

## Status update — 2026-07-28 (for the daily briefing)

**Headline:** The system now runs a strict, phase-gated production plan (safety-first). Six
of nine phases are complete and signed off; the learner was stress-tested against a
brand-new form today and gave us three specific, fixable defects to close next.

**Shipped & signed off today (each with automated tests + an offline proof, no live bookings):**
- **Real success detection (§5.2).** The system now *drafts* how it recognises a confirmed
  booking directly from a captured confirmation page (confirmation-number shape, success
  wording, error markers) instead of a hand-written placeholder — and routes a failed run
  correctly: a genuine business rejection goes to a **human queue and is never auto-retried**,
  while a broken locator is flagged for self-healing.
- **Versioned recipe store (§9.4).** Re-approving a form now produces **v2 without destroying
  v1** — every approved automation contract is kept immutably with a full audit trail
  (previously a re-approval silently overwrote the prior one).
- Test suite: **80 automated checks passing** (70 runner + 10 shared); type-checks clean.

**Today's live capture test — the important finding.** We pointed the learner at a genuinely
new **Create Contact** form (never seen before) to answer "can it learn a new form on its own?"
It ran end-to-end and honestly exposed two real gaps: (1) it reported "100% coverage" on a
form it couldn't actually build — because the quality check counts *fields mapped* but not
*whether each field is uniquely addressable*; and (2) six fields collapsed onto the same
generic address because the extractor didn't use their on-screen placeholder text. **This is
exactly what the test was for** — we converted a vague "it struggles on complex forms" into
three precise, bounded fixes. The safety gate did its job: it will never approve a form it
can't reliably drive.

**Also resolved:** a machine-level Chrome port collision (a second, unrelated browser on this
box was fighting for the same debug port) that was intermittently pointing the tool at the
wrong window — root-caused and cleared.

**Next:** close the two capture defects, re-run the live capture to watch coverage move
honestly, then resume the plan at **self-healing (§6)**. Remaining plan phases after that:
dry-run canary (§7.3) and guarded production rollout (§7.4).

**One dependency on the business side:** to finish the confirmation-detection for the Suspect
form we need **one real, legitimate booking** captured on the live portal (its confirmation
page) — the mechanism is built and already proven on our test portal.

---

## Status update — 2026-07-28 (later): the learner now teaches itself a form end-to-end

**Headline:** We hardened the design-time "learner" — the part that studies a portal form once
and writes the automation recipe — and proved it on a real, previously-unseen form
**end to end**: it discovered the form on its own, filled every field correctly on the live
site, and stopped before submitting. It also transferred to a second, much harder form.

**What we built and proved today (each measured on the live portal, nothing ever submitted):**
- **Contact form — 100% learned, 12/12 fields filled and verified, fully autonomously.** The
  system opened the form, drove the "add email / phone / social" sections itself, filled every
  field, picked the right dropdown options, tolerated the phone-number formatting mask, and
  read every value back to confirm it held — then stopped at the submit button. No human
  clicking, no hand-written selectors.
- **Honesty guardrail that actually fires.** Earlier the tool could *claim* 100% while producing
  an unusable recipe. We fixed that: it now reports true coverage and names exactly which fields
  it couldn't handle. On the Contact form it went from a false "100%" to a real, verified 100%.
- **Second, complex form (Enquiry, 47 columns) — it transferred.** With zero form-specific
  code, it cleanly captured the main fields and all the mode/direction/incoterm selectors, and
  **honestly reported ~39%**, naming the rest. We then *proved why* the rest is missing: those
  fields don't exist on screen until you make an earlier selection — a known, well-scoped next
  step, not a pile of one-off bugs.
- **Quality:** 123 automated checks passing; type-checks clean across the codebase.

**What this means:** the learner reliably teaches itself the common forms end-to-end, and for
the hardest forms it gets the reachable parts right and tells us precisely what's left. The next
build (multi-step "explore every state" capability) is scoped and will lift the complex forms.

**Still true:** learning is supervised by a human once per form (watch the fill, approve), and
nothing is ever submitted during learning — by design.
