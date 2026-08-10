# Learning Phase (Design-Time Agent) — Strict Checklist

The authoritative, end-to-end plan for the learner, taken directly from the
design document. We follow this in order and do not skip steps.

**Primary source:** §4 (esp. §4.1), with §3 (the recipe), §5.2 (success check),
§6.4 (CDP), §9.3 (backend/map-fields), §9.4 (recipe store).

Status key: ✅ done · 🔨 in progress · ⬜ not started

---

## The two kinds of check (read this first)

Every recipe passes through **both**, because each catches what the other can't:

- **Static validation** — reads the recipe text. Catches malformed structure,
  duplicate locators, missing bindsTo, an idempotent submit. Instant, no browser.
- **Dynamic dry-run** — runs the recipe against the live form. Catches locators
  that don't resolve, values a control rejects, and the wrong submit button.

Static is cheap and runs first; **dry-run is never skipped.**

---

## §4.1 — The five steps, in order

### Step 1 — Attended exploration ✅

> *"A developer logs into the portal in a real browser (CDP-attached, see §6).
> The agent navigates to the booking form."*

- [x] Developer launches Chrome with `--remote-debugging-port` + a **dedicated
      profile** (§6.4 — debug port is a footgun; dev machines only)
- [x] Developer logs in **manually** (MFA, captcha — all human)
- [x] Runner attaches over CDP (`connectOverCDP`) and finds the open form tab
- **Files:** `runner/src/learn.ts` · **Layer:** produces the Layer 1 capture (§7.1)

### Step 2 — Structured snapshot ✅

> *"The agent captures the accessibility tree — roles, labels, states — not raw
> pixels."*  Build note: *"prefer getByRole, getByLabel."*

- [x] Capture the accessibility tree (`ariaSnapshot`), not the DOM/pixels
- [x] Normalize to a stable, minimal structure (our addition — determinism)
- [x] Persist the raw capture as a Layer 1 fixture (§7.1)
- [x] **Scope the capture to the form** — capture begins at the form's title
      heading; the nav banner (logo, Home, Ai toggle) is dropped, which also
      removes the logo-as-submit bug at the source
- [x] **Pair each control with its preceding visible text label** — the last
      `text:` line is paired with the next control as its `label`. POL/POD
      (shared placeholder "Country, Port, Airport") are now distinguished by
      label. Regression-tested against the real fixture (21 runner tests pass)
- **Files:** `runner/src/normalize.ts`, `runner/src/learn.ts`
- **Note:** whether a `getByLabel:POL`-style locator actually *resolves* on this
      React app (the label is a sibling, not accessibility-associated) is a
      **dry-run** question (Step 4), not a static one

### Step 3 — LLM proposes bindings ✅ (pending one live re-run)

> *"Claude is given the snapshot plus our DB record schema and returns a draft
> recipe: which field binds to which record property, the action type, and the
> idempotency guess."*

The model proposes **only** what §4.1 lists — bindings, action, idempotency.
Everything else is set by us or a human.

- [x] Record schema is an **input** (§4.1 "our DB record schema"), derived from
      the data source (CSV), not hard-coded — learner is portal-agnostic
- [x] Key stays server-side (§9.1/§9.3); model call is the only AI in the phase
- [x] Output is a **draft** — no successCheck, healingPolicy, version, createdBy
- **Static gates (never trust the LLM):**
  - [x] Structural — matches the recipe schema (Zod)
  - [x] Binding — every `bindsTo` is a real record field
  - [x] Duplicate-locator — no two steps resolve to the same element *(our add)*
  - [x] Requiredness defaulted to `true` server-side — not model-proposed
        (§4.1 does not list it as the model's job)
  - [x] Idempotency: submit forced `false` by the schema (§3.3)
  - [x] Accessibility-first locators preferred (§4.1 build note)
- [x] **Submit chosen from real candidates, not a heuristic** — the normalizer
      passes the form's actual buttons to the backend; the model must pick one,
      and `validateSubmitCandidate` (Gate 3) **rejects** any submit that names no
      known button. The nav logo can no longer be chosen. Human still confirms
      the choice at Step 5
- [x] **Live re-run** confirmed (2026-07-24): 23 fields, 21 candidates, model
      drafted 12 steps + submit and passed all three gates on real data. POL/POD
      distinct, submit correctly chose "Submit" from candidates, all bindings
      resolved. Draft is NOT yet usable — see Step 4 (locators unverified)
- **Files:** `backend/src/services/map-fields.ts`, `validate.ts`, `shared/recipe.ts`,
      `runner/src/{normalize,learn}.ts`

### Step 4 — Dry-run validation ✅ (verified live 2026-07-24)

> *"The agent fills the form using the draft recipe but stops before submit, and
> shows the developer the filled form for visual confirmation. (See §7 on why
> dry-run is the backbone of sandboxing.)"*

- [x] Fill the form using the **shared monitor** — `dry-run.ts` injects the real
      `extension/dist/monitor.js` bundle via CDP and calls the same `fillForm`
      the operator runs
- [x] **Stop before submit** — dry fill returns at `phase:'filled'`; submit is
      never clicked
- [x] **Resolve the submit locator and report what it matched without clicking**
      — new `probeRecipe()` resolves the submit read-only and prints what it hit,
      closing the "green dry-run hides a wrong submit" hole
- [x] Report per step: resolved? which fallback? value applied? drift?
- [x] Leave the form filled in the browser for the developer to eyeball
- [x] **Live run verified** (2026-07-24): 12/12 locators resolve, all 12 fields
      applied and READ BACK as truly applied (select committed, ARIA checkbox
      actually toggled, React fills register), submit resolved but never clicked.
- **Files:** `runner/src/dry-run.ts` (new), `runner/src/inspect.ts` (new, DOM
      diagnostic), `extension/monitor.ts` (`probeRecipe`, label-proximity +
      tail-match resolver, ARIA-checkbox + native-setter fill),
      `extension/monitor.global.ts`, `runner/src/learn.ts` (saves the draft)
- **Known follow-ups (Step 3b / ratify):** custom comboboxes (Country of Origin,
      Category) get text set but the option isn't clicked-to-commit; `origin-city`
      binds to an empty `Ex_Works_Address` — a mis-binding for a human to fix.

### Step 5 — Human ratifies ⬜

> *"The developer corrects any mis-binding, confirms idempotency flags, and
> approves. The recipe is committed to the store with version 1."*

- [ ] Developer reviews the draft + dry-run report; corrects mis-bindings
- [ ] Developer confirms idempotency flags
- [ ] **Mandatory submit confirmation** — ratify refuses to commit until a human
      explicitly picks the submit button from the ranked candidates
- [ ] Re-validate the corrected recipe (all static gates)
- [ ] Commit as **version 1**, `createdBy: "human"`
- **Files:** `runner/src/ratify.ts` (new)

---

## Completing the recipe (not learnable from the booking form)

The booking form does not contain the success contract — it lives on the
**confirmation page**, reached only by submitting. So this is a separate capture,
not part of the form snapshot.

- [ ] **successCheck** (§5.2, all four conditions): capture a confirmation page,
      derive `confirmationRegex` / `readFrom` / `mustContainText` / `errorMarkers`
      — or, for an *enquiry* with no confirmation number, whatever the page shows
- [ ] **healingPolicy** (§3.1/§6): set by us server-side — a safety decision,
      never model-proposed
- **Files:** `runner/src/learn-success.ts` (new), backend

---

## Recipe store (§9.4)

> *"Every recipe version retained; heals arrive as proposals, not live changes."*

- [x] Read side — load + validate a stored recipe
- [ ] **Write side** — commit a ratified recipe; retain every version
- [ ] Storage: single canonical JSON + git history (our approved choice; the doc
      allows "versioned JSON in git")
- **Files:** `backend/src/services/recipe-store.ts`

---

## Definition of done for the Learning Phase

A portal is "learned" when **all** hold:

1. The form was captured via CDP from an authenticated session (§4.1 step 1–2)
2. A draft recipe was produced by the model and passed every static gate (step 3)
3. A dry-run filled the form, resolved (not clicked) the submit, and a developer
   visually confirmed it (step 4)
4. A human corrected mis-bindings, **explicitly confirmed the submit button**,
   and ratified (step 5)
5. successCheck was captured from the confirmation page (not guessed)
6. The recipe is committed as version 1 in the store (§9.4)

Until all six hold, the portal is **not** onboarded and nothing may run against
it unattended.

---

## Where §4.1 sits in onboarding (§8, for context)

The learner is one step of the portal-onboarding runbook. Full order (§8):

1. **Check for an API first** — automate the UI only if there is genuinely no API
2. Capture fixtures (Layer 1) ← *the learner's capture feeds this*
3. Build the mock (Layer 2)
4. **Run the design-time agent** ← *this checklist*
5. Document the cancel/amend path — required before go-live
6. Dry-run canary (Layer 3)
7. Shadow, then guarded production (Layer 4)

---

## Our additions to the doc (flagged, so they can be revisited)

| Addition | Why | Doc basis |
|---|---|---|
| Snapshot normalization | Determinism, focus | §4.1 "structured snapshot" (elaboration) |
| `errorMarkers` in successCheck | §5.2 condition 4 needs a home | §5.2 (§3.1 omitted it) |
| Duplicate-locator rule | Two steps → same element is always a bug | mechanical, doc-consistent |
| Required defaulted server-side | Not observable; §4.1 doesn't list it | §4.1 (bindings/action/idempotency only) |
| Ranked submit candidates + mandatory human confirm | Wrong submit is unrecoverable | §4.1 step 5 (human ratifies) |
| Provider = Gemini (not Claude) | Your call; key stays server-side | §10.1 (provider-agnostic requirement) |
