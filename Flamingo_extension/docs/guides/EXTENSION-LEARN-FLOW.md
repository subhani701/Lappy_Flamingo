# Extension learn → ratify → run — the complete flow

> How the browser extension now does the WHOLE job: learns a login-gated portal form
> by itself, queues it for human sign-off, and then fills/submits real bookings —
> with no CDP runner and no developer at the keyboard. Dated 2026-08-07.

There are **two planes** and **one contract** between them:

| Plane | When | Who runs it | AI? |
|---|---|---|---|
| **Design-time (learn)** | onboarding a new form | the extension, unattended | yes — narrow (binding + sample values) |
| **Run-time (operator)** | every booking | the extension, a person clicks | no — pure DOM replay |

The contract is the **recipe** (`portals/<portal>/recipes/<form>.json`). Learning writes a
*proposal*; a human *ratifies* it into a versioned recipe; the operator plane replays it.
**Nothing is ever submitted during learning, and no recipe goes live without a human.**

---

## 0. One-time setup

```bash
cd Fresh/backend && npm start          # http://localhost:4000  (proposal queue, LLM bind, sample values)
cd Fresh/extension && npm run build    # bundles src/ → dist/
# Load Fresh/extension as an unpacked extension in Chrome (chrome://extensions, Developer mode).
```

- The backend holds the model key (`backend/.env` → `GEMINI_API_KEY`). **The extension never sees it.**
- Learning works **without** a key (deterministic fallbacks); a key makes binding + sample values smarter.
- **New portal host?** Two edits are required before the extension can touch it:
  1. `extension/manifest.json` → add the host to **`content_scripts.matches`** AND **`host_permissions`**.
  2. `extension/src/ui/popup.ts` → add the host to **`PORTAL_BY_HOST`** (host → portalId + display).
  Then `npm run build` and reload the extension. Without (1) the content script never injects; without (2) the popup says "Unsupported page".

---

## 1. Design-time: learn a new form (unattended)

**Operator action:** log into the portal, open the target form in a tab, open the popup →
**"Teach a new form"**. This opens the **Learning Workspace** in its own tab (carrying the
form-tab + portal context). There: type a `form id` (lower-kebab, e.g. `air-booking`), pick the
field schema source (default **"Self-learn from the form (no CSV)"**), press **Learn this form**,
and watch the whole phase stream live (progress log → stats → the queued proposal). The run
executes in the background against the form tab, so it survives closing/reopening the workspace.

Then the extension runs this pipeline in the background service worker
(`extension/src/learn/orchestrator.ts`), streaming progress to the popup:

1. **Guard** — reads form meta; if the form isn't present (e.g. a login wall), it stops with a clear message instead of learning an empty shell.
2. **Capture + explore (F3)** — `content` script reads every control in the form root (an open modal wins over the page behind it), fuses a clean name + locator ladder for each, then drives **add-row / toggle** affordances to reveal conditional/repeatable fields, tagging each revealed field with the click that produced it. Creation dialogs are backed out of, toggles reverted.
3. **Classify** — each control gets a deterministic widget class + interaction strategy (text, combobox, button-group, checkbox, native-select, async-search…). *No AI here.*
4. **Bind** — decide which record field fills which control:
   - **Self-schema (default, CSV-free):** each field's key is derived from the control's own fused name. Binding is **identity** — a control can only bind to its own field, so the CSV↔form mis-mapping class of bug cannot happen.
   - **Bind-to-CSV (optional):** if a CSV was picked, the LLM maps your DB columns → controls (the one place column-matching happens; key stays on the backend).
5. **Sample values** — get one realistic value per field (see §5). CSV mode uses the CSV row; self-schema asks the backend `/sample-values` (AI, with a deterministic fallback).
6. **Probe widget contracts (F6)** — type a sample value into each combobox, watch which panel/rows appear, and record how that widget commits (so the runtime drives it without per-portal patches).
7. **Assemble + coverage gate** — turn bindings into ordered recipe steps (injecting activation clicks before conditional fields) and check every field is mapped / pending / unmatched — never silently dropped.
8. **Structural rules (G3 + G4)** — explore option/toggle interactions, diff the form, and infer `IF…THEN` dependency rules (e.g. "Mode=Road reveals Border Charges"). Reversible; irreversible branches are reported, not forced. This is provenance for the reviewer.
9. **Dry-run** — fill the live form with the sample values via the exact operator fill path, read back what held, and **stop before submit**.
10. **Queue the proposal** — POST draft + model + coverage + rules + dry-run result to `POST /proposals`. It lands in `portals/<portal>/proposals/` as **`status: proposed`**. The popup shows the proposal id, coverage %, edges/rules, and dry-run held/total.

**Nothing is submitted. No recipe is created yet.**

---

## 2. Human ratification (the gate that keeps us safe)

**Primary path — the Review dashboard.** Open the popup → **"Review & ratify proposals (N)"**
(always visible; N = how many await review). This opens a full-tab dashboard
(`extension/review.html`):

- Left: proposals filtered by **Proposed / Ratified / Rejected / All**.
- Right: the selected proposal's **steps table**, **coverage stats**, **dependency rules**,
  **dry-run result**, and raw JSON.
- **Ratify** (green) commits a live versioned recipe. An **Advanced** panel lets the reviewer
  set `entryUrl`, and paste a real `successCheck` / `healingPolicy` JSON (blank = safe defaults).
- **Reject** (with a reason) keeps the proposal for audit without committing.

**Fallback path — API (same endpoints the dashboard uses):**

```bash
curl "http://localhost:4000/proposals?status=proposed"              # the queue
curl "http://localhost:4000/proposals/<id>"                          # full proposal (draft + evidence)
curl -X POST "http://localhost:4000/proposals/<id>/ratify" \
     -H 'Content-Type: application/json' -d '{}'                     # → recipes/<form>.vN.json + active pointer
curl -X POST "http://localhost:4000/proposals/<id>/reject" \
     -H 'Content-Type: application/json' -d '{"reason":"…"}'
```

- Ratify compiles the draft into a schema-valid recipe: stamps `version` (next in the versioned store), `createdBy: human`, a default `healingPolicy` (submit can never auto-heal), and a **placeholder `successCheck`** unless you pass a real one.
- Tune the real confirmation detection by passing `{"successCheck": {...}, "healingPolicy": {...}, "entryUrl": "..."}` — do this once you've captured a real confirmation page (§5.2 of the design).
- Re-ratifying an already-ratified proposal is refused (409). Ratifying the *same form* again later just makes `v2`, `v3`… (immutable history).

---

## 3. Run-time: the operator fills / submits (unchanged)

Once a recipe is live it appears in the popup's **Form** picker automatically (no reload).

1. Operator picks a form + a record + mode (**Dry run** = green default, **Live** = red, armed).
2. Background fetches the recipe + record, the content script fills native fields, the shared widget strategies drive comboboxes/button-groups with **synthetic input** (no debugger).
3. **Submit only when Live AND every field verified** — one trusted click, never repeated; if Save never becomes clickable or its locator is gone, it **HALTS** (never guesses). A dry run has no submit path at all.
4. The result panel shows per-field ✓/✗ and the confirmation (once real success detection is wired).

---

## 4. Where do dry-run VALUES come from? (and yes, the AI makes them)

- **Bind-to-CSV mode:** the first row of the chosen CSV in `portals/<portal>/data/`.
- **Self-schema (CSV-free) mode:** the backend **generates them** — `POST /sample-values`:
  - **AI-first:** if `GEMINI_API_KEY` is set, the model invents one realistic value per field, respecting the widget (for a select/button-group it must pick a *real* option; numbers as digits; dates as `YYYY-MM-DD`; emails/phones well-formed). Reported as `source: model`.
  - **Deterministic fallback:** no key, or the model errors → values are derived from the field name + options (e.g. a button-group snaps to its first real option, an email field → a test address, a port field → "Mumbai"). Reported as `source: fallback`.
  - Option-bearing widgets are **snapped back to a valid option** even if the model drifts, so the dry-run actually holds.
- These values **only** drive F6 probing + the dry-run. They are **never submitted** and never stored on the recipe.

---

## 5. Edge cases & gotchas your friend must know

**Setup / environment**
- Backend down → the popup says "Backend not reachable on :4000". Start it.
- Extension just (re)loaded → **reload the portal tab** so the content script injects.
- New portal → the two edits in §0 (manifest hosts + `PORTAL_BY_HOST`) are mandatory.

**A form is a state machine — one form, many fill paths.** The learner does NOT capture a
single linear script; it explores the form's BRANCHES and records, for every field, the
ordered **activation path** that reveals it (e.g. `Incoterms=EXW → Enquiry Type=Export → this
field`). Fields on a branch are stored as *conditional* (`required:false`). At run time:
- If a branch's controlling field is itself a **record column** (the usual case — `Category`,
  `Mode`), the record's value picks the branch: different records fill the form different ways,
  and each branch's conditional fields fill only when present. Nothing is forced.
- If the controlling trigger is a **pure affordance** (an add-row button, a UI-only toggle, or a
  value on a control that isn't a data field), the recipe carries an **activation step** — a
  click or a fixed `activateWith` value — and the path's hops run **in order** before the field.

**Covered now:** add-row repeatable sections; checkbox / boolean-toggle reveals; value-driven
reveals on segmented **button-groups / tiles** (Enquiry Type, Mode, Direction, Incoterms);
**multi-hop** branches (a choice inside a revealed branch, bounded depth); shared branch prefixes
emit one activation, not many. All reversible, budgeted, never submitting.

**The honest frontier (advanced where tractable — validate LIVE before trusting):**
- **Combobox / async / native-select controlling fields** (`Category`, `Load Type`): only
  button-groups/tiles/checkboxes are driven as reveal triggers today; combobox/select reveal
  enumeration is deferred (G7). Fields gated only behind those aren't captured yet.
- **Depth:** multi-hop is bounded (default depth 2) and budgeted — very deep trees are partial.
- **Calendar-popup date pickers:** native `<input type=date>` fills; a calendar *button* is
  captured but not driven.
- **Multi-page wizards (Next/Continue):** not traversed yet.
- **Coverage is honest, not total:** whatever a branch the engine can't drive gates stays
  `unmatched` in the proposal for the reviewer — never silently claimed as covered.

**During learning**
- **Learn from a CLEAN form.** Pre-opened repeatable rows / conditional sections get captured as always-present and mis-attribute the activation edges. Reopen the form fresh before each learn.
- Learning **mutates the live form** (types into fields, opens rows, toggles, fills the dry-run). After a learn run the form is dirty — **reopen it fresh** before the next learn or before an operator run.
- **Async search fields (ports, countries, carriers):** an AI/fallback value like "Mumbai" may not match a real server option for *this* account's data → that field shows "no matching option" in the dry-run. Inherent — we can't know the server's list offline. Not a structural failure.
- **Irreversible controls** (e.g. mutually-exclusive segmented toggles with no deselect) are detected and *reported*, not forced; re-navigation restore (design G6) isn't built yet, so a structural probe can leave the form on a changed branch. Reopen fresh.
- **Nothing drivable** (0 supported controls) → learn fails with "assembled draft invalid" (a recipe needs ≥1 step).
- **Coverage gate can say "needs review"** (duplicate/degenerate locators, unmatched columns) — the proposal is still queued; the human decides. It is *not* auto-committed.
- **Long forms + MV3:** a very long learn could outlive the service worker if Chrome idles it; progress is checkpointed to `storage.session` but an in-flight run isn't auto-resumed. Fine for ~1–2 min forms; reopen the popup to see final state.
- **Form id** must be lower-kebab (`[a-z0-9-]`); the popup rejects anything else.

**Ratify / run-time**
- A proposal never becomes live on its own — **someone must ratify**.
- `successCheck` is a permissive placeholder until tuned from a **real captured confirmation page** — so "confirmed" detection is not yet trustworthy for live submits.
- **No sandbox on these portals.** A Live submit is a real, binding booking. Keep dry-run green and a human in the loop; document the portal's cancel/amend path before go-live.
- Submit is **never** auto-healed or retried — a broken submit locator halts.

---

## 6. What's proven vs not (be honest with him)

- **Proven (offline/CI):** 181 runner + 10 shared tests; all four workspaces type-check; extension builds; backend proposal POST→list→ratify→v1 commit (+409 guard); `/sample-values` fallback + option-snapping.
- **Not yet exercised end-to-end in a real Chrome tab** — the in-page capture / exploration / dry-run can only be validated against a live, logged-in portal (needs an operator-present session). That is the next real-world checkout step.
