# Capture-Any-Form — Architecture v3 (source-informed)

> Written after reading the **actual** Voltus "New Enquiry" React form + its reusable
> widgets + the team's proven Playwright filler. Every claim below is grounded in that
> source, but **no portal-specific selector or field name leaks into the engine** — the
> engine recognises *widget families* and *generic DOM patterns*, not Voltus.

---

## 0. TL;DR — what changes vs v2

v2 treated every control as "a thing to probe generically", re-inventing the interaction
per instance → non-deterministic. The source shows real forms are built from a **small,
finite set of reusable widget families**, each with a **stable DOM contract**. v3:

1. **Scope capture to the form** (exclude page chrome / the app toolbar).
2. **Recognise the widget FAMILY** (deterministic), then *validate* it on the instance —
   don't re-probe from scratch.
3. **Observe async options semantically** (typed text in a floating panel) — the only
   reliable signal, because these widgets have **no `aria-controls`, no `role=option`**,
   and portal to `document.body`.
4. **Prove commitment at dry-run, not during learning** — the committed value lives in
   **React state**, not the DOM, so there is nothing to read back while learning.
5. First-class **repeatable groups** (cargo Option/Row) and **file uploads**.
6. **Classify date-pickers** by date-mask affordance.

---

## 1. The widget families (the core insight)

The Enquiry form uses exactly these families. A generic classifier recognises each by
**structural signal**, and each family has a fixed interaction contract:

| Family | Generic recognition signal | Open | Observe options | Commit | Verify (dry-run) |
|---|---|---|---|---|---|
| **text / number / textarea** | `input`/`textarea` by type | — | — | type value | read `.value` |
| **native-select** | `<select>` | — | native `<option>`s | select | read `.value` |
| **button-group** | run of buttons w/ a shared group + a "selected" class toggle | — | the buttons | click the one whose label matches | selected class present |
| **radix-select** | `role=combobox` **+ `aria-controls=…`** + real `role=option` rows | click | the owned listbox (aria-controls) | click option | rendered label |
| **cmdk-select** | `[cmdk-item][data-value]` rows, `Search…` input | click | cmdk list | click item | rendered label |
| **portal-search** | `input[role=combobox]`, **no aria-controls**, options in a **portal to body** (`popover-container-*` wrapper near trigger), rows = `<button>`/`cursor-pointer` div | focus + **type** | **semantic: the typed text appears in a small floating panel** | click row | rendered label |
| **location-cascade** | input placeholder like `"Country, Port"`/`"Country, City"`, **inline** absolute panel, cascading country→city→port, **gated** by a prior field | focus + type | semantic (typed text) | click row (+ map-pin for Sea/Air) | rendered label |
| **date-picker** | button/text showing a **date mask** (`dd/mm/yyyy`, `mm-dd-yyyy`…) + calendar icon → grid | click | day-grid `[role=gridcell]`/day cells | click day | rendered date |
| **checkbox** | `input[type=checkbox]` **OR** `[role=checkbox]/[role=switch]` (Radix: `data-state`) | — | — | ensure-checked | `checked` / `aria-checked` / `data-state` |
| **file-upload** | file input, or an "Upload/Attach/drag-drop" affordance | click | — | **set a file path** (CDP `setInputFiles`) | file name shown |
| **repeatable-group** | an "Add row / New option" affordance materialising a row template | add-row | — | per-row templated steps | row count == record |

**Why family-recognition beats per-instance probing:** shadcn / Radix / cmdk /
react-day-picker are ubiquitous. Recognising the *family* means a brand-new portal built
on the same kit is understood **instantly and deterministically**, with a single
validation probe — not a flaky rediscovery each run.

---

## 2. The pipeline (7 stages)

```
Capture(form-scoped) → Classify(family) → Explore(rules) → UFM(IR)
        → Bind(record) → Compile(recipe, fail-loud) → Dry-run(verify commitment)
```

1. **Capture — form-scoped.** Find the form region (heading + submit + field subtree).
   **Exclude page chrome**: the app toolbar's Workspace/Schema/**Solution** selectors
   (cmdk Radix Selects) are navigation, not fields. *(This is why "Enquiry" appeared as
   a phantom field — it's the Solution picker.)* Generic rule: a control outside the
   form's heading→submit subtree is chrome.
2. **Classify — family, not just class** (§1). Deterministic, from structural signals.
   *(Fixes "Ready to Load": a date-mask button → date-picker, not a combobox.)*
3. **Explore — rules** (unchanged, proven): single-hop reveal/hide + behavioral +
   ordering rules; reactive dependency discovery from the portal's own guard text
   (*"select Country of Origin first"* is a real toast). Irreversible triggers run last.
4. **UFM — the IR** (unchanged): union of controls (each tagged with its **family** +
   learned contract), presence rules, dependencies, repeatable-group metadata.
5. **Bind — record → fields.** LLM (or deterministic name-match) maps CSV columns to
   fields; **repeatable groups** bind to the mode's line-item CSV; **uploads** bind to a
   file path. This is where the *correct* value reaches each field (vs the harness's
   crude name-match that typed "sea_imp_fcl" into a dropdown).
6. **Compile — recipe** (unchanged, fail-loud): lower UFM+binding → flat, ordered,
   activation-annotated step list. Family → runtime strategy. Reject anything unproven.
7. **Dry-run — verify commitment** (the RIGHT place for proof): fill with the real
   record, read back each field's **rendered label** (React state), confirm §5.2. A
   contract that can't be committed with real data fails here — loud, with the row.

---

## 3. Two corrections the source proves we need

- **C1 — date-picker classification.** `Ready to Load` is a calendar (placeholder
  `dd/MM/yyyy` → react-day-picker), currently mis-learned as a combobox → **false
  contract**. Fix: classify by date-mask affordance → calendar strategy. *Generic.*
- **C2 — form-scoped capture.** The toolbar **Solution picker** ("Enquiry") is page
  chrome, not a field. Fix: capture only the form subtree. *Generic (form vs chrome).*

Both are **classification/capture**, not async-learner, fixes — the async learner
(text-anchored) is already correct.

---

## 4. Two reverts the source proves were architecturally right

- **Semantic (text-anchored) async observation** — the widgets have **no `aria-controls`,
  no `role=option`**, and portal to `document.body`; the only reliable universal anchor
  is *the typed query appearing in a small floating panel*. Structural `observeOverlays`
  is defeated by the FlexLayout app shell.
- **No commit-verification during learning** — the committed value is **React state**, not
  a DOM value/hidden input; there is nothing to read back while learning. Commitment is
  proven at **dry-run** against the rendered label.

---

## 5. What a complete Enquiry needs (data)

The main form fields come from **`Enquiry_Master.csv`** (one row = one enquiry). A *full*
Sea/Import/FCL enquiry also needs the **cargo Option/Row** sub-form data and (if hazardous)
an **upload file**:

| Purpose | File | Handled today? |
|---|---|---|
| Main form record | `Enquiry_Master.csv` | ✅ yes (fields), ⏳ binding = harness name-match |
| Sea cargo lines | `Sea/Sea_FCL.csv` · `Sea_LCL.csv` · `Sea_BULK.csv` | ⏳ needs repeatable-group (§1) |
| Air cargo lines | `Air/Air_SC.csv` · `Air_ULD.csv` | ⏳ repeatable-group |
| Road cargo lines | `Road/Road_FTL.csv` · `Road_LTL.csv` | ⏳ repeatable-group |
| Hazardous upload | a PDF (e.g. `IMO.pdf`) bound to `Upload_Documents` | ⏳ needs file-upload step |

Only the mode in the master row's `Mode_of_Shipment` + `Transportation_By` is needed
(Sea/FCL → just `Sea_FCL.csv`). The line-item CSVs use `Enquiry_ID, Option_no, Row_no` to
build repeated UI rows.

---

## 6. Honest status of "the Enquiry recipe" today

The pipeline currently produces a **validated UFM + a compiled step plan**, but **not yet a
committed, runnable recipe**, because: (a) binding is the crude harness name-match, not the
real column→field map; (b) `Ready to Load`/`Enquiry` need C1/C2; (c) repeatable cargo +
upload aren't lowered yet; (d) submit + successCheck come from ratification. The compiler
**correctly refuses** to emit a recipe that would guess — that refusal is the feature.

**Path to a real Enquiry recipe:** C1 + C2 → repeatable-group lowering → file-upload step →
LLM binding → ratify (submit + successCheck) → dry-run verification. Each is a bounded,
generic addition; none is Voltus-specific.
