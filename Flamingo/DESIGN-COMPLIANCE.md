# RPA-Design.docx — Compliance Cross-Check

Every requirement in `RPA-Design.docx` (v1.0, July 2026), mapped to what exists in this
codebase. Status: ✅ built · 🟡 partial · ⬜ not built. Evidence is a real file/symbol.

---

## §1 Design principles

| Principle | Status | Evidence / gap |
|---|---|---|
| Claude decides, code acts (LLM never in booking hot path) | ✅ | LLM only in `backend/src/services/map-fields.ts`; runtime is pure DOM (`extension/monitor.ts`) |
| Deterministic-first, AI-on-failure (recipe runs zero LLM) | 🟡 | Recipe runs zero-LLM ✅; but "AI-on-failure" needs the healer (§6) — **not built** |
| Heals proposed, not applied | ⬜ | No healer, no proposal path |
| Positive success confirmation | ✅ | `shared/success-check.ts`, `successCheck` schema (regex + mustContain + errorMarkers) |
| Idempotency-aware (submit never auto-repeats) | ✅ | `recipe.ts` submit `idempotent: z.literal(false)`; `neverAutoHeal` must include "submit" |

## §2 Architecture — three planes

| Plane | Status | Evidence / gap |
|---|---|---|
| Design-time agent | ✅ (exceeds doc) | `learn2`, `map-fields`, plus the G-track exploration engine (G1–G6) + widget-learning — far beyond the doc's "explore + identify fields + emit recipe" |
| Run-time monitor | ✅ | `extension/monitor.ts` `fillForm`→`submitRecipe`→`checkSuccess` |
| **Self-healing plane** | ⬜ **MISSING** | `backend/src/routes/design-time.ts:3` literally says *"diagnose-heal (the fixer, §6) will join it here."* It never did. **This is a whole plane of the doc, unbuilt.** |

## §3 Recipe contract

| Requirement | Status | Evidence |
|---|---|---|
| Versioned JSON, single contract | ✅ | `shared/recipe.ts` (Zod), versioned store `runner/src/recipe-store.ts` |
| Ordered locator fallback chain, accessibility-first | ✅ | `locatorChainSchema` primary+fallbacks; F1 locator ladder |
| Idempotency flags govern healer | ✅ (schema) | present; **consumer (healer) missing** |
| `healingPolicy` (autoHealActions/neverAutoHeal/minConfidence/retryBudget) | 🟡 | in schema (`recipe.ts:235`); **nothing reads it** — no healer |
| `successCheck` (confirmationRegex/readFrom/mustContainText/errorMarkers) | ✅ | full schema + evaluator |

## §4 Design-time agent (the doc's 5 steps)

| Step | Status | Evidence |
|---|---|---|
| Attended exploration (CDP-attached real browser) | ✅ | `chromium.connectOverCDP` in runner |
| Structured snapshot (accessibility tree, not pixels) | ✅ | `shared/capture-dom.ts` roles/labels/states |
| LLM proposes bindings | ✅ | `map-fields.ts` |
| Dry-run validation (fill, stop before submit, show human) | ✅ | `runner/src/dry-run.ts` |
| Human ratifies → recipe v1 committed | ✅ | `runner/src/ratify.ts` + versioned store |
| Build note: prefer getByRole/getByLabel | ✅ | F1 ladder is accessibility-first |

## §5 Run-time monitor

| Requirement | Status | Evidence / gap |
|---|---|---|
| Execution loop (load → assert ready → steps → submit → success-check → write/escalate) | ✅ | `monitor.ts` + background orchestration |
| Assert `readySelector` | ✅ | in `fillForm` |
| §5.2 detection: all four conditions must hold | ✅ | `success-check.ts` (regex ∧ region ∧ marker text ∧ no error markers) |
| "Never let a heal silence a real problem" → business errors to a human queue | ⬜ | no healer, no business-error queue |
| Write confirmation number back to shipments DB | 🟡 | outcome recorded/reported in extension; **no shipments-DB write-back** wired |

## §6 Self-healing layer — ⬜ ENTIRELY UNBUILT

| Requirement | Status |
|---|---|
| Detect (package failed step + fresh snapshot + error) | ⬜ |
| Diagnose (Claude → new locator + confidence) — `diagnose-heal` endpoint | ⬜ (stub comment only) |
| Gate on idempotency + confidence (submit/low-confidence → HALT + page human) | ⬜ |
| Remediate (apply, retry single action, cache for the run) | ⬜ |
| §6.2 circuit breaker (cap heals at `retryBudget`; mass-heal → route to design-time; track heal rate) | ⬜ |
| §6.3 governance (log every heal; open PR/review record; CI never commits; production heal gets run through but queues for ratification) | ⬜ |
| §6.4 CDP attach mechanism | ✅ (`connectOverCDP`) |

## §7 Sandboxing (4 layers)

| Layer | Status | Evidence / gap |
|---|---|---|
| **1 · Recorded HAR fixtures** (offline replay, CI every commit; incl. failure fixtures) | ⬜ | No `routeFromHAR` record/replay. Unit tests exist, but not HAR-replayed portal pages. |
| **2 · Local mock portal** (own it, real submit, fault injection) | ✅ | `mock/server.js` + `runner/src/mock-check.ts`: happy path, **move-submit → HALT**, rename→fallback, error-reject. Strong. |
| **3 · Dry-run vs real portal** (read-only, human confirms) | 🟡 | `dry-run.ts` ✅; **scheduled canary (hourly, drift-alert) ⬜** |
| **4 · Guarded production** | 🟡 | human-in-the-loop submit (popup arms real submit) ✅; **shadow mode ⬜, rate-limit ⬜, kill-switch ⬜, cancel/amend doc ⬜** |

## §8 Onboarding runbook

| Requirement | Status | Evidence / gap |
|---|---|---|
| Repeatable checklist | 🟡 | `RUNBOOK.md` covers capture/learn/dryrun/ratify; missing the full §8 sequence |
| **Check for an API first** | ⬜ | not a documented onboarding gate |
| Capture fixtures (L1) / build mock (L2) / design-time / dry-run canary / shadow→guarded | 🟡 | L2 + design-time + dry-run present; L1 fixtures + canary + shadow missing |
| **Document cancel/amend path (required before go-live)** | ⬜ | not produced per portal |

## §9 Components

| Component | Status | Evidence / gap |
|---|---|---|
| 9.1 MV3 extension (host_permissions, popup login gate, content/background split, key on backend) | 🟡 | extension exists (content/background/popup, key server-side ✅); **verify the popup login gate ("nothing runs until operator signs into our system") — currently a portal/record selector, not an attributable auth gate** |
| 9.2 CDP runner (design-time, canary, audits) | ✅ | runner does design-time; canary/audits ⬜ |
| 9.3 Backend: map-fields ✅, **diagnose-heal ⬜**, recipe store ✅, **approval queue ⬜**, **rate-limit ⬜**, **kill-switch ⬜** | 🟡 | `backend/src/routes/design-time.ts`, `recipes.ts`, `records.ts` |
| 9.4 Recipe store ✅ + **approval queue for proposed heals ⬜** | 🟡 | store versioned; ratify is a manual CLI, not a heal-proposal queue |

## §10 Open risks (tracking items)

ToS sign-off ⬜ · session-expiry detection (login-wall pause) ⬜ · silent-accept-with-error (shadow mode) ⬜ · confirmation-format-drift alert ⬜ · double-booking (submit non-idempotent) ✅.

---

## The honest bottom line

**Solidly built (meets or exceeds the doc):** the recipe contract (§3), the design-time
agent's 5-step flow (§4) — in fact massively exceeded by the G-track exploration engine,
the run-time monitor + §5.2 positive detection, idempotency safety, CDP attach (§6.4), and
Layer-2 mock-portal testing with fault injection (§7.2).

**The doc's biggest unmet requirements, in priority order:**
1. **§6 Self-healing plane — entirely unbuilt.** A whole third of the architecture. The
   recipe schema is healer-ready (idempotency, healingPolicy) but there is no
   detect→diagnose→remediate, no `diagnose-heal` endpoint, no circuit breaker, no
   approval queue.
2. **§7.4 Guarded-production controls — kill-switch, rate-limit, shadow mode, cancel-path
   doc.** These are the safety spine for ever submitting for real; currently only
   human-in-the-loop exists.
3. **§9.3/§9.4 approval queue** for proposed heals (depends on #1).
4. **§7.1 Layer-1 HAR fixtures** + **§7.3 scheduled dry-run canary** (drift alerting).
5. **§9.1 attributable operator login gate** ("nothing runs until the operator signs into
   *our* system") — verify/implement.
6. **§8 process gates:** "check for an API first" + per-portal cancel/amend doc.

**Scope note:** the doc's canonical target is a *booking* portal (CALOGI/Danata air
booking → confirmation number). Our live work has been a *CRM Enquiry* form (no
confirmation-number booking). The three-plane architecture and recipe contract apply
identically, but "success = confirmation number in expected shape" is booking-specific;
for the Enquiry form, success detection needs its own success markers.
