# Voltus Freight — Intelligent RPA for Login-Gated Portals

Automates data entry into third-party logistics portals that offer **no API and no test
mode**. It runs inside the operator's real, already-authenticated browser session, learns a
portal's forms once, and then fills (and, when armed, submits) bookings deterministically —
with AI kept out of the hot path and a human ratifying every recipe before it goes live.

Full spec: [`docs/design/RPA-Design.docx`](docs/design/RPA-Design.docx).

---

## Architecture — three planes around one contract

| Plane | When | AI? | Where it lives |
|---|---|---|---|
| **Design-time learner** | onboarding a form | Yes (narrow) | `extension/src/learn/` + `backend` (LLM) |
| **Run-time monitor** | every booking | No — pure DOM | `extension/src/runtime/` |
| **Self-healing** | on failure | Yes | *not built yet* |

The contract between them is the **recipe** — a versioned, Zod-validated JSON document
(`shared/recipe.ts`). The learner writes a *proposal*; a human *ratifies* it into a live
versioned recipe; the run-time replays it. **Nothing is submitted during learning, and no
recipe goes live without a human.**

The extension owns both design-time and run-time (the doc's §9.1 vehicle absorbing §9.2's
job), so onboarding needs no CDP debug port — everything happens in the browser + a local
backend that holds the model key.

---

## Repository layout

```
extension/            MV3 Chrome extension — the operator + design-time product
  src/
    background.ts        service-worker orchestrator (talks to the backend)
    content.ts           content script (owns the page DOM)
    runtime/             the run-time monitor plane (monitor.ts, monitor.global.ts)
    messaging/           background↔content transports (dom-bridge, learn-bridge)
    learn/               design-time learner (capture, structural, orchestrator)
    ui/                  popup, learning workspace, review dashboard (side panels)
  manifest.json · build.mjs · popup.html · learn.html · review.html · icons/

backend/              Node/Express — the key-holder & brain (§9.3)
  src/routes/            recipes, records, record-schema, proposals, design-time (AI)
  src/services/          recipe-store, proposal-store, map-model, sample-values,
                         explore-suggest, classify-widget, strategy-overrides, model
shared/               the recipe contract + all pure, transport-agnostic logic
runner/               CDP/Playwright runner (developer research + the test suite)
mock/                 a local mock portal (Layer-2 sandbox, §7.2)
portals/              per-portal data: data/ (CSVs) · proposals/ · recipes/ · fixtures/
docs/                 design/ (specs) · guides/ (runbooks) · journal/ (history)
```

Each of `extension/ backend/ shared/ runner/ mock/` is an independent npm package with its
own `package.json` and `tsconfig.json`.

---

## Quick start

```bash
# 1. Backend (holds the model key; serves recipes/records/proposals + AI endpoints)
cd backend
cp .env.example .env         # set GEMINI_API_KEY to enable the AI features (optional)
npm install && npm start     # http://localhost:4000

# 2. Extension
cd ../extension
npm install && npm run build # bundles src/ → dist/
# Load unpacked in chrome://extensions (Developer mode) → select the extension/ folder.
```

Open a portal form (logged in) in a tab, click the extension icon, and use the popup.
Design-time and review UIs open in the **side panel** beside the form.

---

## The flow (all inside the extension)

1. **Teach a new form** → opens the Learning Workspace side panel.
2. It **captures** the form, **explores** its branches (checkboxes, button-groups, selects,
   comboboxes; multi-hop; AI-guided when mechanics stall), **binds** fields (self-schema by
   default — no CSV — or bound to a CSV's columns), and **dry-runs** on the live form with
   real/AI values. Nothing is submitted.
3. It shows **coverage, what it missed, and a per-field dry-run**. You can type a **hint to
   the AI** (which changes mapping, exploration, *and how a control takes input*), **re-learn**,
   **dry-run with fake values**, and **ratify** — all in the panel.
4. **Ratify** compiles the proposal into a live versioned recipe (`portals/<portal>/recipes/`).
5. The operator popup then fills / (armed) submits that recipe deterministically.

Detailed walkthrough + every edge case: [`docs/guides/EXTENSION-LEARN-FLOW.md`](docs/guides/EXTENSION-LEARN-FLOW.md).
Command-line capture flow: [`docs/guides/RUNBOOK.md`](docs/guides/RUNBOOK.md).

---

## Configuration

- **`backend/.env`** → `GEMINI_API_KEY` (and optional `GEMINI_MODEL`). The key **never leaves
  the backend** (§9.1). Without a key the learner still works via deterministic fallbacks
  (heuristic exploration, option-snapped sample values); the AI mapping / exploration /
  widget-fixing / hint-driven strategy changes are active only **with** a key.
- **Universal test mode**: the manifest currently matches `http://*/*` + `https://*/*` so any
  form can be learned. Before production, narrow this to an explicit allow-list of portal
  hosts in `manifest.json` and `PORTAL_BY_HOST` in `src/ui/popup.ts`.

---

## Testing

```bash
cd runner  && npm test    # unit suite (runner + shared logic)  — 192 tests
cd shared  && npm test    # shared contract tests                — 10 tests
# type-check any package:  npx tsc --noEmit
# rebuild the extension:   cd extension && npm run build
```

---

## Honest status

- **Built & proven offline:** the recipe contract; the full design-time learner (capture →
  branch exploration → AI-guided reach → bind → widget-contract learning → dry-run → proposal);
  the versioned proposal→ratify→recipe store; the run-time monitor; the side-panel UI.
- **Not built:** the self-healing plane (§6); scheduled dry-run canaries and guarded-production
  guards (kill-switch / rate-limit / shadow mode, §7.4).
- **Frontier (advanced, needs live validation — not claimed complete):** calendar-popup date
  pickers, multi-page Next/Continue wizards, and very deep multi-hop branch trees. Coverage is
  reported **honestly** — whatever the learner can't reach is listed as *missed*, never faked.
- **First real submit** against a live portal, and tuning `successCheck` from a captured
  confirmation page, remain to be done (the mechanism exists; needs one real booking).
