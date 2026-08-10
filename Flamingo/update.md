# Voltus Freight RPA — Work Log

A date-wise summary of progress, written to be shared. Plain-language; the detailed
engineering journal is in `Task.md`.

**What we're building:** a portal-agnostic RPA platform that learns a login-gated web form
once and produces a safe, deterministic, human-approved "recipe" to fill it automatically —
starting with the Voltus Enquiry form as the proving ground. Three planes (per the design
document): a **design-time learner**, a **run-time monitor**, and an **AI self-healing** layer.

Legend: ✅ done · 🟡 in progress · ⬜ not started

---

## 2026-08-08

- **Fixed a dry-run showstopper: a stray pop-up form now gets closed automatically so the fill
  continues.** On the Competitive Intelligence form, one dropdown offered a "+ Create Job Type
  Master" entry; the filler picked it, which opened a *create-new* window on top of the form — and
  every field after that failed ("control not found") because they were hidden behind it. Two
  fixes: (1) the filler now **refuses to pick any "+ Create / Add new" row** — it only ever
  chooses an existing option (we never create records); (2) if a stray window opens anyway, the
  tool now **detects and closes it (Esc → Cancel/Close → click-away) and carries on** with the
  remaining fields. It's careful never to close a form that *is* itself a pop-up — those are
  marked safe first. Applied to both the dry-run and the approval step. Verified: all four
  components type-check, extension rebuilt, **300 tests pass**.
- **Analysed a colleague's version of the extension (read-only) and compared it to ours.** Key
  finding: it's the *same* codebase forked at an earlier point — he built an in-browser learner
  and a side-panel "Learning Workspace" (the exact in-extension capability we'd been planning),
  but branched before our newer engine (unified model, fail-loud compiler, multi-hop) and recent
  fixes. His failures on the Contact and Competitor forms trace to capture bugs our code shares
  by lineage: field names polluted by section headings (phantom fields), whole-page capture when
  the form isn't a pop-up dialog, unresolved custom dropdowns, and repeated/"add-another" rows
  captured as a single field. Proposed a merge — his in-browser shell + our stronger engine +
  fixes for those shared capture bugs — as a plan for approval. Nothing implemented; read-only.
- **First successful no-spreadsheet Enquiry capture (live).** Ran the new no-CSV flow on the real
  form: the AI proposed values for all 40 fields, the tool learned **14 of 18** interactive
  widgets, and — the proof point — it **wrote a 36-step draft recipe** ready to dry-run (the fix
  from earlier today, confirmed working live). A nice side effect: giving the AI a *realistic*
  city value ("Singapore") **recovered the Destination City search box**, which had failed in
  every prior run. Four dropdowns were correctly refused rather than guessed (a flaky country
  search, an address picker that opens a dialog, a charges dropdown, and the top toolbar control
  that isn't really a form field). Also noted honestly: a few of the 36 captured "fields" are
  not genuine form inputs (an unlabelled box, an internal toggle, the toolbar control) — a
  capture-scoping cleanup to do. Next: dry-run the draft on the live form.
- **Prepped the no-spreadsheet Enquiry live pass — and closed the gaps that would have broken it.**
  Reviewed the whole capture→dry-run→approve flow like a checklist and found the real blocker:
  the capture command produced the fill *plan* but never saved the **draft file** the dry-run
  reads — so a dry-run would have failed with "no draft". Fixed: capture now writes a
  schema-checked draft recipe (with a reliable "form loaded" signal and a best-guess submit
  button you confirm later), and refuses to write a broken or empty one. Verified the other
  risks are already safe: the data-file reader handles awkward field names, and the dry-run never
  aborts when a field is missing (so the many conditional fields that aren't visible are simply
  reported, not fatal). Wrote a step-by-step operator runbook (`RUN-ENQUIRY-NOCSV.md`). Full
  check green: all four components type-check, extension builds, **300 automated tests pass**.
  Honest limitation logged: the AI picks each field's value independently, so it doesn't yet
  guarantee cross-field consistency (e.g. an Incoterm valid for the shipping mode it chose) —
  fine for a fill test, must be corrected before real use.
- **Made the Chrome extension portal-agnostic.** It was hard-wired to the Voltus Freight host;
  now it works on *any* portal with no code change — it derives the portal's identity from
  whatever site is open, and known sites just get a nicer display name. Renamed to "Flamingo
  RPA", backend address synced to the new port. Verified: type-checks clean, builds clean.
- **Set up a second portal (HRMS) for use.** Confirmed the identity the extension will derive
  for `hrms.voltusfreight.com` and created its folder tree so learning and running line up.
- **Added a "no spreadsheet needed" capture mode.** A brand-new form can now be learned and
  test-filled *without* any hand-authored data file: the AI proposes one realistic value per
  field (and for dropdowns, snaps to a real listed option so an invalid value is impossible).
  The proposed values are written out as an editable file so the form can be dry-run
  immediately — clearly marked as AI test data to be replaced with real data before any live
  run. Made this mode explicit so it can never silently pick up an existing data file.
  Verified: all components type-check clean; 10 automated backend checks pass.

## 2026-08-07

- **Ran the Enquiry form capture live (via a colleague at the browser) and fixed the one real
  blocker.** The whole pipeline ran end-to-end on the real form — ~39 fields captured, the
  dependency rules and form model built, 13–14 of the interactive widgets learned, all evidence
  files saved. The AI field-binding step initially bound **0** fields; root-caused to the model
  echoing field ids wrapped in the prompt's display brackets, so every id failed an exact match.
  Fixed with a small normaliser (strip brackets/whitespace, fall back to the field's name).
- **Re-ran and confirmed the fix live:** binding went **0 → 20 fields**, producing a real
  19-step ordered fill plan with correct ordering, and the compiler correctly refused the one
  field it couldn't prove (a flaky search box) rather than guessing. Confirmed the ~27
  "unmatched" spreadsheet columns are almost all *correctly* unmatched (system-generated ids,
  or conditional cargo fields not yet revealed) — not silent failures.

## 2026-08-06

- **Started bringing in the real Enquiry data assets** from the freight repo (data only, not the
  Playwright scripts): the master CSV, the 7 per-mode cargo line-item CSVs, and the `IMO.pdf`
  upload file — arranged into a per-form "record bundle" so one command has everything a full
  Enquiry needs. (Manifest tying them together: pending.)
- **Confirmed, against the design document, exactly what the AI is given:** at design time the
  LLM receives the *accessibility snapshot + the record schema* and returns field→column
  bindings; for self-healing it receives *the failed step + a fresh snapshot + the error* and
  returns a candidate locator. The AI never sees raw page HTML and never touches a live booking.

## 2026-08-05

- **Fixed the root cause of widget-learning flakiness.** A stray keypress during learning was
  corrupting the form between fields; removing it restored learning to **14/16** widgets on the
  complex Enquiry form, with every server-backed search box recovered.
- **Validated our approach against the portal's real source code** — confirmed our two key
  design choices were necessary, not lucky.
- **Measured the project against the official design document** — produced two written reviews
  (`DESIGN-COMPLIANCE.md`, `DESIGN-TIME-PIPELINE.md`). Honest headline: the learning engine is
  strong; the biggest not-yet-built pieces are the self-healing plane and production safety
  controls (both deferred by design, both now tracked).
- **Reorganised the codebase** into clean, responsibility-based folders across all four
  components — verified green at every step (250+ automated checks), nothing lost.
- **Adopted a stricter "definition of done":** measure by *deliverables produced*, not steps
  coded; and **get classification correct before saving any artifact** (a saved artifact is
  canonical, so a mistake would propagate).
- **First correctness fix:** date fields are now correctly recognised as calendars, not
  dropdowns (a real bug that would have poisoned every downstream artifact).

## 2026-08-03

- **Delivered the Unified Form Model (G5) and the Recipe Compiler (G6).** Together these turn the
  explored form into a single validated model and then compile it into a recipe — and the
  compiler **refuses to emit a recipe that would guess** (fail-loud safety).
- **Widget-learning campaign:** drove the number of dropdown/search widgets successfully learned
  from **2 → 8 → 13 → 23** on the deep Enquiry form, each step a proven root-cause fix, no
  hardcoding.
- Briefly prototyped moving the learner into the Chrome extension, then **reverted it** to keep
  the design-time engine as the single stable foundation first.

## 2026-07-31

- **Froze the "Design-Time Form Compiler" architecture** and built its foundation (G1): a stable
  way to fingerprint and diff a form's structure, so the engine can tell what actually changed
  when it interacts with the page.

## 2026-07-30

- **Widget Contract Learning (F6):** the system now *learns* how each custom dropdown opens and
  commits a value, instead of relying on hand-written rules — so a new widget shape is learned,
  not coded.
- Extension now lists recipes dynamically (a freshly-approved form appears with no reload).

## 2026-07-28

- **Proved the learner teaches itself a form end-to-end on the live site:** on the Contact form
  it opened the form, drove the add-email/phone sections itself, filled and verified **12/12**
  fields, and stopped before submitting — fully autonomously, no hand-written selectors.
- **Added an honesty guardrail** so the tool reports true coverage and names exactly which fields
  it couldn't handle (no more false "100%").
- **Transferred to the harder Enquiry form (47 columns)** with zero form-specific code, captured
  the main fields honestly, and identified precisely why the rest were missing (they only appear
  after an earlier selection) — a scoped next step, not a pile of bugs.
- Removed a browser-security dependency so the same code runs in both the developer tool and the
  operator extension.

## 2026-07-27

- **First end-to-end design-time run committed:** captured a real form, used AI to propose the
  field bindings, dry-ran it (filled without submitting), a human approved it, and saved a
  versioned recipe — the core design-time loop, working.
- Wired the Chrome extension to the real portal (operator delivery vehicle).
- Fixed widget/conditional fill bugs; added an instrumented pipeline trace for debugging.

## 2026-07-24

- **Made the learner production-ready** end-to-end: dry-run, trusted-input widget handling, and
  the human ratification step that commits a recipe.

## 2026-07-23

- **Stood up the AI foundation:** the backend can call the model, and the developer tool captures
  a form's accessibility tree over the browser (design-time capture).
- Built the **learner (field-binding) service** and restructured the backend properly.
- **Adopted TypeScript + Zod** for a shared, validated recipe contract, a validation gate, and a
  shared run-time monitor — the safety spine everything else builds on.

## 2026-07-21

- **First working skeleton committed:** the recipe format, a local mock portal (our own safe
  sandbox), the backend, and the Chrome extension — the three planes scaffolded.

## 2026-07-20 — Project start

- **Kickoff.** Received and studied the Voltus Freight RPA design document. Set the architecture:
  a design-time learner, a run-time monitor, and an AI self-healing layer, all built around a
  single versioned "recipe" — and the core safety rules (deterministic run-time, AI only at
  design-time and healing, nothing submitted without human approval).

---

## Where we are now (rolling status)

| Capability | Status |
|---|---|
| Capture form over the browser (accessibility snapshot) | ✅ |
| Explore the form to reveal hidden/conditional fields (single + multi-hop) | ✅ |
| Learn every dropdown / search / date / upload widget | 🟡 core families done; a few structural ones (repeat tables, tabs) remain |
| Build the Unified Form Model + business rules | ✅ |
| Compile a safe recipe (fail-loud, never guesses) | ✅ |
| Dry-run on the live form (fill, never submit) + human approval | ✅ |
| Save canonical artifacts (snapshot, model, bindings, recipe) | 🟡 code done; needs one live run to emit files |
| Run-time monitor (deterministic replay, positive success check) | ✅ |
| AI self-healing plane | ⬜ deferred (stub in place, fails safe) |
| Production safety (kill-switch, rate-limit, shadow mode) | ⬜ deferred |

**In one line:** the design-time engine learns and compiles the Enquiry form end-to-end today
for the reachable, learnable parts, and stops loudly on anything it can't yet do — nothing is
ever submitted during learning.
