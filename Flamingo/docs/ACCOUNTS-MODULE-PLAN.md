# Plan — Post VoltusWave (Zoho Books) accounts data into the Voltus Accounts module

> CEO ask: *"post VoltusWave accounts data into the Voltus accounts module. Use Flamingo (our
> Chrome plugin); post data from Zoho Books to our accounts module using first-time AI and later
> just Playwright."*

This maps **exactly** onto our three-plane RPA architecture. The CEO's "first-time AI, later just
Playwright" is precisely the doc's **design-time learner (AI, once) → run-time monitor
(deterministic, every record)**. So this is our product pointed at a new **source** (Zoho) and a
new **target** (Voltus Accounts module). Nothing is off-architecture.

---

## 0. The decision that must come first (RPA-Design.docx §8: "Check for an API first")

The doc is explicit: *"Before automating the UI at all, ask whether an API exists. A real API
beats browser automation on reliability every time and removes the sandbox problem entirely.
Automate the UI only when there is genuinely no API."*

Here, **both ends differ from the doc's "hostile third-party portal" premise**:

| End | Reality | Implication |
|---|---|---|
| **Zoho Books** (source) | A mature **REST API** (invoices, bills, chart of accounts, journals, contacts) | We should **pull via API**, never scrape Zoho. Non-negotiable. |
| **Voltus Accounts module** (target) | **Our own product** — very likely has a backend API to create accounts records | If it does, **API→API is the correct engineering answer** and browser automation is the wrong tool. |

So the **#1 question to answer before building**: *Does the Voltus Accounts module expose an API
(or DB write) to create these records?*
- **If yes** → the reliable solution is **Zoho API → transform → Voltus API**. No RPA needed. (We
  should say this plainly; it's cheaper and more robust.)
- **If no** (the module is UI-only, or we want operator attribution/audit via Flamingo, or this is
  a deliberate proof of the RPA product) → **browser automation via Flamingo is justified**, and
  the plan below applies.

**Recommendation:** confirm this with the Accounts-module team. Plan below assumes the
browser-automation path the CEO asked for, but we flag the API path as the likely-better default.

---

## 1. How the ask maps to our architecture

| CEO's words | Our system |
|---|---|
| Zoho Books (accounts data) | **Record source** — replaces the CSV/DB stand-in (a new `records` adapter) |
| Voltus Accounts module | **New target form to learn** (like Enquiry, but Accounts) |
| Flamingo (Chrome plugin) | **Run-time / operator plane** (§9.1 extension) |
| "first time AI" | **Design-time learner** (§4): AI learns the module once → a recipe |
| "later just Playwright" | **Run-time replay** (§5): deterministic, zero AI, per record |

The **recipe** is the contract between them (§3): design-time writes it once; run-time replays it
for every Zoho record.

---

## 2. The end-to-end flow (doc-faithful)

```
ONBOARDING (once, human-supervised, AI)
  Developer logs into Voltus, opens the Accounts module   (manual login/MFA — §6.4)
        ↓ CDP attach (developer/design-time mechanism)
  Capture → Explore → Classify → Dependencies → UFM
        ↓
  Zoho object schema (fields) + UFM  →  backend LLM binding  →  bindings.json
        ↓
  Compile recipe → LIVE dry-run (fill, never submit) → human ratify → recipe v1

EVERY RECORD (deterministic, no AI)
  Zoho Books API ──pull records──► backend (record source)
        ↓
  Flamingo (or Playwright) loads recipe v1
        ↓ deterministic fill + post into the Accounts module
  success check (record posted / confirmation id)  →  write status back
```

**Source is API, target is browser.** Only the *target* (Accounts module) is browser-automated;
the *source* (Zoho) is read via its API — its objects become the "record schema" the LLM binds to
the Accounts-module fields.

---

## 3. Reuse vs. new

**Reuse as-is (already built + proven on Enquiry):**
- Whole design-time engine: CDP capture → explore (single + multi-hop) → classify → rules → UFM →
  **LLM binding** → fail-loud compiler → dry-run → ratify → versioned recipe.
- Run-time monitor (deterministic fill + positive success check).
- Flamingo (the extension) as the operator vehicle.
- The `records` adapter seam (today CSV; swap in a source).

**New to build:**
1. **Zoho Books connector** — a `records` adapter that pulls accounts records via Zoho's API
   (OAuth). Its object fields = the record schema for binding. *(~1 adapter + OAuth.)*
2. **Onboard the Accounts module** — a new portal/form capture target (same process as Enquiry).
3. **Success check for a "post"** — the Accounts module's positive confirmation (a created-id /
   toast / row appearing) instead of a freight confirmation number (§5.2 tuned per target).
4. **Write-back** — record in our store (and/or Zoho) that a given account was posted (idempotency
   key so we never double-post — §3.3).

**Open (needs an answer):**
- Which **Zoho objects** are "accounts data"? invoices? bills? chart-of-accounts? journal entries?
  contacts? Each maps to a different Accounts-module screen and a different recipe.
- Runtime vehicle: **Flamingo (extension)** vs **Playwright (CDP batch)** — see §5.

---

## 4. Phased milestones

- **M0 — API-first check (§0).** Confirm whether the Accounts module has a create API. If yes,
  recommend API→API and stop here. *(1 conversation with the module team.)*
- **M1 — Scope the objects.** Pin exactly which Zoho object(s) → which Accounts screen(s). Get a
  couple of sample records. *(no code)*
- **M2 — Learn the Accounts module (design-time).** Developer logs into Voltus, opens the module;
  run the pipeline (capture→explore→UFM→bind→compile→dry-run). Produces recipe draft + artifacts.
  *(reuses the engine we just finished for Enquiry.)*
- **M3 — Zoho connector.** Backend adapter: OAuth + pull the scoped objects → record schema +
  rows. Prove one real Zoho record flows in.
- **M4 — Dry-run with a real Zoho record.** Fill the Accounts module from one Zoho record, **never
  post**; human verifies every field. Ratify recipe v1.
- **M5 — Guarded first post (§7.4).** One record, human-approved post, success-check + write-back +
  idempotency. Then a small batch behind a kill-switch/rate-limit.
- **M6 — Deterministic run (the "later just Playwright").** Batch-post N Zoho records via the
  ratified recipe, zero AI, with per-record status + reversibility plan (how to void a mis-post).

---

## 5. Runtime vehicle — Flamingo vs Playwright (a decision to confirm)

The CEO named both Flamingo and Playwright. Per the doc they serve different roles:
- **Flamingo (extension, §9.1)** — operator plane, no debug port, attributable login. Best if a
  **human operator** triggers posts inside their own Voltus session.
- **Playwright/CDP (§9.2)** — dev/onboarding/**batch**. Best for an **unattended bulk migration**
  of many Zoho records.

Since this is an **internal VoltusWave→Voltus** data movement (our own systems), an unattended
**Playwright batch** may be the simplest runtime — and matches "later just Playwright." Flamingo
fits if posting should be operator-driven/audited. *Both replay the same ratified recipe
deterministically;* the recipe doesn't change. **Confirm which runtime the CEO wants.**

---

## 6. Risks / safety (doc §7, §10.2)

- **Double-posting** — submit is non-idempotent forever (§3.3). Need a Zoho-record → Voltus-record
  idempotency key + write-back so a re-run never posts twice. **Critical for accounts data.**
- **No sandbox** — the Accounts module has no test mode; use dry-run (read-only) as the canary,
  and a guarded first post with a documented **undo/void path** before any batch.
- **Zoho auth** — OAuth token refresh handled server-side (key stays on backend, §9.3).
- **Field-mapping correctness** — accounts data must map exactly (a wrong ledger/amount is worse
  than a freight typo); the human ratification gate (§16) must show amount/account/date bindings
  explicitly.

---

## 7. What to ask, to unblock

1. **Does the Voltus Accounts module have a create/post API or DB write?** (decides API-vs-browser)
2. **Which Zoho Books objects** are "accounts data" to post? (invoices / bills / journals / COA / …)
3. **Zoho API access** — can we get an OAuth client (read scope on those objects)?
4. **Runtime**: operator-driven (Flamingo) or unattended batch (Playwright)?
5. **Idempotency**: what uniquely identifies an already-posted account, so we never double-post?

---

## 8. First concrete step (once M0/M1 answered)

Onboard the **Accounts module** exactly as we did Enquiry: developer opens it logged-in in the
CDP Chrome; run the design-time pipeline to a **draft recipe + dry-run** using **one sample Zoho
record** — proving the AI-learns-once → deterministic-replay loop on the real module **before**
wiring the full Zoho sync. That is the smallest slice that demonstrates the CEO's vision working
end-to-end.
