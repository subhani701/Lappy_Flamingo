# RUNBOOK — capture & learn flow (commands, in order)

> All portal commands run from `Fresh/runner/`. Live steps drive the operator's real,
> logged-in Chrome over CDP (§6.4). Nothing is ever submitted during learning.

## 0. One-time environment (per session)

```bash
# ONE Chrome on the debug port, dedicated profile (§6.4). Only one process may own 9222.
chrome --remote-debugging-port=9222 --user-data-dir="$HOME/chrome-automation"
#   → then log into the portal MANUALLY (username, MFA, captcha, control-unit = human)

# Backend — LLM binding + records + recipe store
cd Fresh/backend && npm start          # http://localhost:4000
```

## A. Learn a form → working recipe (production flow)

Reopen the form **fresh** (repeatable rows / conditional sections closed) before each live step.

```bash
cd Fresh/runner

# 1. LEARN — capture → classify → explore (F3) → bind (LLM) → coverage gate
#    → probe widget contracts (F6). Writes drafts/<form>.json + fixtures/<form>.model.json
npm run learn2  -- <portalId> <formId> <csvFile>

# 2. (reopen fresh) DRY-RUN — replay the draft, fill live, STOP before submit, read-back verify
npm run dryrun  -- <portalId> <formId> <csvFile>

# 3. (reopen fresh) RATIFY — watch fill, confirm submit (mandatory), confirm successCheck
#    → commits versioned recipe: recipes/<form>.vN.json + active pointer (§9.4)
npm run ratify  -- <portalId> <formId> <csvFile>
```

Example (Competitive Intelligence):

```bash
npm run learn2 -- automation-voltusfreight-net competitivetest CompetitiveIntelligence.csv
npm run dryrun -- automation-voltusfreight-net competitivetest CompetitiveIntelligence.csv
npm run ratify -- automation-voltusfreight-net competitivetest CompetitiveIntelligence.csv
```

## A2. Learn a form IN THE EXTENSION (no CDP runner, unattended)

The design-time learner now ships inside the extension (doc §9.1 owning §9.2's job),
so onboarding needs **no debug port and no developer at the keyboard** — an operator
leaves the logged-in form open and the extension does capture → explore → bind →
probe → coverage-gate → dry-run itself, then queues a **proposal** for a human to
ratify later. Nothing is ever submitted; nothing goes live without ratification.

```bash
# Backend (proposal queue + optional record-schema + LLM bind) — same one process.
cd Fresh/backend && npm start                     # http://localhost:4000
cd Fresh/extension && npm run build               # rebuild content+background+popup

# Then, in Chrome (extension loaded, operator logged into the portal, form open):
#   Popup → "Teach a new form (design-time)" → name the form → Learn this form
```

- **CSV-free by default (self-schema):** each field is keyed from the form's own
  fused name — no CSV↔form binding to mis-map. Pick a CSV in the panel only to bind
  to your DB columns (that's the one LLM column-match step).
- Result is a **proposal** in `portals/<portal>/proposals/`. Review + ratify it:

```bash
curl "http://localhost:4000/proposals?status=proposed"           # the review queue
curl -X POST "http://localhost:4000/proposals/<id>/ratify" \
     -H 'Content-Type: application/json' -d '{}'                  # → recipes/<form>.vN.json + active
# ratify accepts {successCheck, healingPolicy, entryUrl} to tune from a real capture
```

The CDP-runner flow in **§A** still works and remains the tool for deep offline
research; the extension flow is the operator-facing, unattended path.

## B. Diagnostics / research tools (standalone, safe)

```bash
# F6 — probe each combobox live, print the learned widget contracts (no re-learn)
npm run probe    -- <portalId> <formId> <csvFile>

# G3/G4 — evidence-based structural exploration + inferred rule IR (report-only; reverts; no submit)
#         prints metrics, dependency edges, before/after coverage, and IF…THEN business rules
npm run explore2 -- <portalId> <formId> <csvFile> [budget]
```

## C. Offline checks (no portal; safe in CI)

```bash
npm run test         # unit tests (runner + shared)
npm run check        # tsc --noEmit
npm run check:mock   # Layer-2 mock: real submit + fault injection (§7.2)

cd Fresh/extension && npm run build    # rebuild the monitor bundle — dry-run/probe/explore2 inject it
```

## Ordering rules to remember

- `learn2`, `dryrun`, `ratify` each **mutate the live form** (open rows, fill) → **reopen the form fresh** before each.
- Rebuild the extension (`extension && npm run build`) after any `monitor.ts` change — `dryrun`/`probe`/`explore2` inject `extension/dist/monitor.js`.
- `explore2` is safe anytime (reverts, never submits); for a **clean** before/after coverage number, run it on a freshly-opened form.
- Learn from a **clean initial state**: pre-opened rows/conditionals are captured as always-present and mis-attribute activation.

## The record schema (CSV) — what it is and isn't

The `<csvFile>` supplies the **record schema** (the field list the learner binds form controls
onto) and the **sample values** used by dry-run + F6 probing. The CSV is the current *adapter*
for the record schema — the architecture treats it as pluggable (any field-list source works).
Pure **structural capture** (controls, widget contracts, dependency rules) needs **no** record
schema — see `explore2`, which learns the form's structure/rules from the DOM alone.
