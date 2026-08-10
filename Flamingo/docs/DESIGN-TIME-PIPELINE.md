# Design-Time Pipeline — the blueprint (doc-checked)

Cross-checked against `RPA-Design.docx` §1/§2/§4/§5.2/§9. This is the authoritative shape of
the **design-time plane** (§4): it ends **only** when a human has ratified a versioned recipe.
It does NOT include run-time execution (§5), extension orchestration (§9.1), or self-healing
(§6) — those are separate planes.

Generic for any portal. Deterministic throughout, except **one** LLM call at field-binding.

---

## The 11-phase flow (faithful to §4.1)

```
1  Developer prep    launch Chrome w/ CDP, log in manually, navigate to the form   (no automation)
2  Capture           attach over CDP → accessibility snapshot (roles/labels/state)  (no LLM)   §4.1
3  Exploration       drive every widget; reveal hidden/conditional/repeat/dialog    (no LLM)
4  Classification    every control → widget family                                  (deterministic)
5  Dependency disc.  Country→POL→POD, Hazardous→IMO, etc. → dependency graph         (deterministic)
6  Snapshot merge    all explored states → ONE Unified Form Model (UFM, the IR)      (deterministic)
7  LLM mapping       UFM + DB/CSV schema + rules → bindings/actions/order  ── the ONE LLM call ── §4.1
8  Recipe generation compiler lowers UFM + bindings → recipe.draft.json              (deterministic) §3
9  Dry run           fill every field on the LIVE portal, NEVER submit; verify       (read-only)     §5.2/§7.3
10 Human review      developer visually confirms every field/value/dep/upload/date/row            §4.1
11 Ratification      approve → versioned recipe committed to the store               → DESIGN-TIME ENDS §9.4
```

## Measure by DELIVERABLES, not phases

Design-time is complete only when every **artifact** exists on disk (not merely when the logic
runs). "The computation exists" ≠ "the deliverable exists."

## The pipeline is the DOCUMENT'S flow (graphs are internal)

The design-time architecture is centered on the document's flow — nothing more:

```
Snapshot
   │  (internal exploration — graphs used HERE if they help; not a persisted contract)
   ▼
Unified Form Model  ──►  LLM Binding (backend)  ──►  Recipe (draft → dry-run → ratified vN)
```

**Graphs are an implementation detail, not the architecture.** A Widget / State / Dependency
graph MAY exist internally to make exploration/UFM-building simpler, and MAY later be persisted to
`debug/` **only if it materially helps a downstream capability (e.g. §6 self-healing diffing
graphs)**. They are NOT canonical artifacts and the architecture must not revolve around graph
serialization. (Corrected on review — the earlier "three persisted graphs → graphMerge" framing
over-elevated an internal detail.)

## Canonical artifacts (the permanent recipe contract)

Freeze ONLY these per portal. Everything else (graphs, exploration traces, frontier search,
widget-learning cache) is dev/debug output under `debug/`, not part of the contract.

```
capture/   enquiry.snapshot.json      ← IMMUTABLE EVIDENCE — persisted IMMEDIATELY on capture
ufm/       enquiry.ufm.json           ← derived (re-derivable from snapshot)
bindings/  enquiry.bindings.json      ← LLM output, persisted before compile (debug LLM alone)
recipe/    enquiry.recipe.draft.json · recipe.v1.json (+ metadata)
dryrun/    enquiry.report.json
debug/     graphs, traces, contracts-cache … (optional, non-canonical)
```

**The snapshot is the raw evidence; everything else is derived.** If classification improves
tomorrow, we re-derive `snapshot → ufm → recipe` WITHOUT recapturing the portal.

---

## Folder shape — corrected for doc fidelity

The proposed by-plane tree is adopted as the **design-time blueprint**, with two corrections so
it stays faithful to the doc, and mapped onto the CURRENT workspace layout (which already matches
§9's three delivery vehicles — we do not physically re-move files a second time):

| Blueprint concept | Doc ref | Lives in (current tree) |
|---|---|---|
| capture/cdp (attach, snapshot, explorer, observer) | §4.1, §6.4 | `runner/src/capture/` + `runner/src/exploration/` |
| widgets/classifier + families | §4.1 | `shared/model/form-model.ts` (classifier) + `shared/model/widget-contract.ts`; families split out as §1.3 progresses |
| discovery (dependency graph, state explorer, frontier, UFM builder) | §4.1 | `runner/src/exploration/` + `shared/model/unified-form-model.ts` |
| **llm (prompts, bindFields, buildRecipe, validators)** | **§9.3 — BACKEND, not runner** | `backend/src/services/llm/` (key stays server-side); `design-time` calls it via `map-fields`. **CORRECTION 1.** |
| dry-run (executor, verifier, report) | §5.2, §7.3 | `runner/src/dry-run/` (+ `shared/runtime/` verify/success-check) |
| ratify (review, approve, reject) | §4.1, §9.4 | `runner/src/ratify/` |
| recipe compiler | §3 | `shared/recipe/compiler.ts` |
| recipe-store (versioned + bindings/successCheck/metadata) | §9.4 | `portals/<portal>/recipes/` |
| **run-time plane** | **§5** | `extension/runtime/` + `shared/runtime/` — **kept as a sibling plane. CORRECTION 2.** |
| **self-healing plane** | **§6** | `backend/routes/healing.ts` (stub, 501) — **kept as a sibling plane. CORRECTION 2.** |

**Correction 1 — LLM on the backend (§9.3/§1):** the Anthropic/Gemini key and `map-fields` live
on the backend; the design-time runner is a thin client. Putting prompts/keys in `design-time/`
would move the key off the server — a doc violation.

**Correction 2 — all three planes present (§2):** design-time is NOT the whole system. `run-time`
(§5) and `self-healing` (§6) remain co-equal planes in the repo, even while healing is a stub.

---

## DECISION (confirmed)

**Adopt as blueprint on the current workspace tree** — keep `shared/ runner/ backend/ extension/`
(they already are the doc's §9 delivery vehicles). This file is the spec + artifact contract; we
do NOT physically re-layout into by-plane folders. LLM stays on the backend (§9.3).

---

## Deliverable status (the doc's measure — artifact must exist on disk)

`logic` = computation exists & is proven. `artifact` = persisted as a named file. Design-time is
DONE only when `artifact` = ✅ for every row.

Canonical deliverables only (graphs/traces/contract-cache are internal `debug/`, NOT on this list):

| Deliverable | logic | artifact | Where / note |
|---|---|---|---|
| Accessibility Snapshot | ✅ | ⬜ | `runner/capture/`; **persist immediately** to `capture/*.snapshot.json` — immutable evidence, the one artifact NOT gated on correctness |
| Unified Form Model | ✅ | ⬜ | G5 builds it; `explore2` prints, doesn't write `ufm/*.json`; re-derivable from snapshot |
| LLM Bindings | 🟡 | ⬜ | `backend map-fields` real; not wired into pipeline; no `bindings.json` |
| Recipe Draft | ✅ | ✅ | `portals/<portal>/drafts/*.json` |
| Dry-Run Report | ✅ | ⬜ | `dry-run.ts` prints; no `dryrun/*.report.json` |
| Ratified + Versioned Recipe | ✅ | ✅ | `portals/<portal>/recipes/*.json` (+ `.vN`, §9.4) |

**Headline:** computation proven; **2 of 6 canonical artifacts persisted** (recipe draft +
ratified/versioned). Snapshot is the next (and earliest) artifact. Graphs are internal detail, not counted.

**Not design-time (other planes):** Run-time §5 ✅ (`extension/runtime/monitor.ts`, §5.2 detection); Self-healing §6 ⬜ (`backend/routes/healing.ts` stub, 501).

## GOVERNING PRINCIPLE — correctness before persistence

> **The snapshot persists IMMEDIATELY** (raw, immutable evidence — captured once, never blocked on
> classification). **DERIVED artifacts (UFM, bindings, recipe) are not frozen until classification
> and exploration are correct** — a canonical derived artifact would otherwise inherit a
> mis-type (e.g. date-picker → combobox). So: capture-and-persist snapshot early; re-derive
> everything downstream from it as the learner improves, without recapturing the portal.

## Work order — A→E (correctness first, then freeze)

**Phase A — Finish discovery (make the learner correct)** — still inside §4.
- A1 Widget-family classification, IN ORDER: date-picker ✅ → upload → async searchable →
  dialog picker → repeatable groups → wizard → tabs → tree/grid. (Foundational: a stable contract
  per family makes exploration reliable.)
- A2 Exploration completeness: multi-hop reveals · nested dialogs · conditional states · repeat groups
- Gate: live-proven on Enquiry, no mis-classifications, before freezing any DERIVED artifact.
- **Exception — persist the snapshot NOW** (immutable evidence; not gated on A).

**Phase B — Freeze the derived artifacts (only after A):** `ufm.json` → `bindings.json` →
`recipe.draft.json` → `dryrun.report.json` → ratify `recipe.vN.json`. Graphs stay INTERNAL
(`debug/`), not part of the contract.
```
capture/  enquiry.snapshot.json (now) · enquiry.manifest.json
ufm/      enquiry.ufm.json          bindings/ enquiry.bindings.json
recipe/   enquiry.recipe.draft.json · recipe.v1.json      dryrun/ enquiry.report.json
debug/    (optional, non-canonical) graphs · traces · contract-cache
```

## Graphs — internal only, if used

Graphs are an implementation detail, not the contract. IF the explorer uses them internally (or we
later persist them to `debug/` because they help §6 self-healing diff structure), shape them as
real data structures: Widget Graph (nodes `{widgetId,type,label,role,locator}`, edges
`contains/insideDialog/insideTable`), State Graph (nodes `{stateId,hash}`, edges
`click/select/open`), Dependency Graph (edges `reveals/enables/requires/filters/orders`). Do NOT
build the architecture around graph persistence.

## Per-form manifest — index of the CANONICAL artifacts

`capture/enquiry.manifest.json`:
```json
{ "portal": "...", "form": "Enquiry", "capturedAt": "...", "snapshotVersion": 1,
  "snapshot": "snapshot.json", "ufm": "ufm.json",
  "bindings": "bindings.json", "recipe": "recipe.v1.json" }
```

## Current step

**Phase A1 — widget classification** (families in order); date-picker done ✅. Next: **upload**.
**Also persist the snapshot immediately** (immutable evidence, not gated on A). Prior context:

**Phase A1 (superseded framing) — widget classification**, starting with the **date-picker** (active mis-type bug),
then upload → repeatable → dialogs/tabs/wizard. Nothing is persisted during Phase A.
