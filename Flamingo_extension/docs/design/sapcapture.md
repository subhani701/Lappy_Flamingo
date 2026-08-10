# SAP Web GUI — capture flow

> How to bring an **SAP Web GUI** form (browser-rendered: SAP GUI for HTML / Web Dynpro
> ABAP / Fiori-UI5) into the learn-once → recipe → deterministic-replay system. This is a
> **flow + adaptation plan**, evidence-driven: we *measure* the real SAP DOM before
> committing to any SAP-specific code. Dated 2026-08-03.
>
> **In scope:** browser-rendered SAP (has an HTML DOM we can reach over CDP).
> **Out of scope:** SAP GUI for Windows (desktop thick client) — no browser DOM; would need
> SAP GUI Scripting, a different transport (the *architecture* transfers, the capture layer
> does not).

---

## What already transfers (no new work)

- **Structural capture, classification, exploration, rule inference** — all DOM-based (G1–G4). They work on any HTML form.
- **Capture needs NO CSV.** `explore2` learns controls, widget contracts, and `IF…THEN` rules from the DOM alone. A record schema is only needed later to *bind* + generate a runnable recipe — and for SAP that is the **SAP data model** (BAPI/IDoc/OData/CDS field list), not a hand-made CSV.
- **Login-gated, stateful session** fits the operator/CDP model (§6.4) exactly.
- **Unknown widget shapes are LEARNED, not patched** (F6): SAP F4 value-help, smart fields, dropdowns → learned contracts, no runtime patches.

---

## Phase S0 — Reconnaissance (read-only, do this FIRST)

Answer three questions that decide all the effort. One read-only run does it.

```bash
# 0. Chrome on the debug port + log into SAP manually + open the target SAP form
chrome --remote-debugging-port=9222 --user-data-dir="$HOME/chrome-automation"

cd Fresh/runner
# 1. Point the explorer at the live SAP form — NO CSV needed. Reports controls, edges, rules.
npm run explore2 -- sap <formId>
```

Then inspect the DOM directly (a throwaway probe) to answer:

| Q | How to tell | If YES → |
|---|---|---|
| **1. Is the form inside an iframe/frameset?** | `document.querySelectorAll('iframe,frameset').length`; SAP GUI-for-HTML almost always uses a frameset | **Frame-aware capture needed** (S1) — the single biggest adaptation |
| **2. Does it emit roles/labels, or is it table-soup?** | count `[role]`, `<label>`, `aria-label`; SAP GUI-for-HTML (ITS) is table-heavy/thin; Web Dynpro/Fiori are richer | thin → lean on F1 proximity-label fallback; may need SAP id-pattern locators |
| **3. Do interactions post back to the server (full re-render)?** | click a dropdown/tab; watch for a network POST + whole-frame re-render | **longer stability waits + re-navigation revert** (S2) |

Record the answers before writing any SAP code. `explore2` is safe (reverts, never submits) even if partial.

---

## Phase S1 — Frame-aware capture (only if Q1 = yes)

SAP GUI-for-HTML renders the work area in a frame. Our extractor/monitor run on the top
document, so today they'd capture the frameset shell, not the form.

- **Adaptation:** capture inside the target frame. Playwright exposes frames (`page.frames()` / `frameLocator`); the content-script/monitor must run in the frame that holds the form (pick the frame whose document has the form controls / the SAP work-area id).
- **Bounded change:** `extract.ts` + the monitor injection + `explore2` gain a "which frame" step (choose the largest frame containing form controls, or the SAP `#WORKING`/`#ITSMenu`-style work-area frame). No architecture change — a transport detail.
- **Validation:** re-run `explore2` scoped to the frame; controls captured > 0, edges discovered.

## Phase S2 — Server-round-trip handling (only if Q3 = yes)

SAP posts back on many interactions (F4 help, dropdowns, tab changes), re-rendering the frame.

- **Longer stability waits:** the G3 stability check (two equal signatures) already handles re-renders; raise the per-interaction wait for SAP (server latency). Config, not redesign.
- **Reversibility:** a postback is often NOT cleanly reversible → the G3 irreversibility detection (already built) fires, and **G6 re-navigation restore** (re-open the transaction fresh) becomes the restore path rather than in-place revert. This is exactly the case the architecture anticipated.
- **Locator stability across postbacks:** SAP Web Dynpro ids are generated but pattern-stable; prefer role/label (F1) and SAP id-patterns as fallbacks. Validate that a control's locator survives a postback.

## Phase S3 — Value-help (F4) widgets

SAP F4 value-help opens a search popup (sometimes a new window). This is a widget shape.

- **F6 learns it:** run `npm run probe` against SAP dropdowns/search fields — it types, observes the value-help popup, and records the `optionContainer`/`optionRow`/`commit` contract. If the popup is a **separate window**, add window-target handling to the probe (bounded).
- **No runtime patch** — the learned contract drives it deterministically.

## Phase S4 — Bind to the SAP data model + compile

- Supply a **record schema** from SAP (not a CSV): a BAPI/IDoc structure, an OData/CDS entity field list, or an exported field list. The learner's binding step consumes any field list (CSV is just the current adapter).
- Then the normal flow: `learn2` (bind + coverage gate + widget contracts) → `dryrun` (fill live, stop before submit) → `ratify` (versioned recipe).
- For a first pass without an SAP schema, run **capture-only** (`explore2`) to produce the structure + rules; binding follows once the SAP field list is available.

---

## The command flow (once S1–S3 adaptations are in)

```bash
cd Fresh/runner

# Reconnaissance / structure + rules (no CSV, no data model needed)
npm run explore2 -- sap <formId>                     # controls, dependency edges, IF…THEN rules

# Learn widget contracts on SAP dropdowns / F4 value-help
npm run probe    -- sap <formId> <recordSchema>

# Full learn → dry-run → ratify (needs the SAP record schema + a sample record)
npm run learn2   -- sap <formId> <recordSchema>
npm run dryrun   -- sap <formId> <recordSchema>      # fills live, STOPS before submit
npm run ratify   -- sap <formId> <recordSchema>      # versioned recipe
```

(`<recordSchema>` = a CSV-shaped field list for now; swap for an SAP data-model adapter later.)

---

## Known risks / boundaries (honest)

- **Frameset depth / nested frames** — pick the correct work-area frame; nested frames add hops.
- **Non-reversible postbacks** — handled by irreversibility detection + re-navigation restore (G6), but leaves the form on a changed transaction (design-time, attended — acceptable).
- **New-window value-help** — needs window-target handling in probe/monitor (bounded add).
- **Server-side-only validation on submit** — unlearnable offline (we never submit); same boundary as any portal (§16). One guarded live submit or shadow-mode is the only answer — a business decision.
- **SAP GUI for Windows (desktop)** — out of scope; different transport entirely.
- **Stateful navigation / locks** — re-opening a transaction to restore may hit SAP locks; re-nav restore must handle "record locked" gracefully.

---

## Decision gate

After **S0**, we will know exactly which of S1–S3 are needed and can size the work honestly.
Do **not** build SAP-specific code before S0 evidence. The likely outcome for SAP Web GUI is
**frame-aware capture (S1) + longer waits/re-nav restore (S2) + value-help contract learning
(S3)** — all bounded additions on top of the existing engine, not a redesign.
