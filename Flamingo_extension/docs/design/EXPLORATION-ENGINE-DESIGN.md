# The Design-Time Form Compiler — Architecture (v2)

> A design-time system that **learns arbitrary enterprise forms** and **compiles** them
> into deterministic runtime recipes — safely, efficiently, with near-complete coverage
> and honest boundaries. This is not "LLM form filling"; it is a compiler: explore →
> capture → normalize → **deterministic inference** → **Unified Form Model (IR)** →
> **Recipe Compiler** → runtime recipe. Supersedes the single-hop `explore.ts` (F3) and the
> v1 exploration design. Dated 2026-07-31.
>
> **STATUS: ARCHITECTURE FROZEN (2026-07-31).** Approved trades: (1) loud-partial over
> intractable-complete; (2) effect-partition stability over probabilistic sampling; (3)
> IR+Compiler split. Refinements locked: UFM `schemaVersion` (§10); rule evidence/confidence
> metadata (§7). Build proceeds **G1→G8, one phase at a time, evidence before continuing.**

---

## 0. Framing: a compiler, not a scraper

Two ideas anchor everything:

**(a) Explore structure, not values — `Σ` not `∏`.** The exponential trap assumes a state
is a full value-assignment (∏ vᵢ = 20¹⁰). For *learning* we only need the **reachable
control set** and the **dependency/business-rule graph**. Which of 20 ports you pick is
irrelevant to that. So the state space is the small lattice of *structural shapes*, not the
astronomical set of value tuples.

**(b) Separate the IR from the target.** The learner does **not** emit recipe JSON. It
produces a **Unified Form Model (UFM)** — a rich graph of controls, dependencies, and
business rules — via a **deterministic inference** front-end. A separate **Recipe Compiler**
back-end lowers the UFM into a flat, ordered, executable recipe. The runtime consumes only
compiled recipes. This mirrors a real compiler: `source → IR → target`, with the LLM
confined to one narrow semantic pass.

```
 Explore ─▶ Capture ─▶ Normalize ─▶ Deterministic Inference ─▶ Unified Form Model (IR)
                                                                      │
                                                       LLM Mapping ◀──┤  (semantic binding only)
                                                                      ▼
                                                              Recipe Compiler ─▶ Recipe JSON ─▶ Runtime
```

---

## 1. State model — Structural vs Behavioral

The single most important refinement: **structure defines the graph NODES; behavior is an
annotation ON nodes/edges, never a new node.** This is what lets behavioral variation
(India-ports vs USA-ports) be captured *without* multiplying the state space.

### 1a. Structural State — defines nodes

```
StructuralState = {
  stepKey:   wizard step / active tab / open dialog        (ordinal, stable)
  controls:  sorted set of ControlSig
}
ControlSig = hash(stableLocator, widgetClass, visible, enabled, required)
```

Excludes all volatile data (values, option contents, framework ids, animation classes,
text). Canonical hash → two shapes are equal iff hashes match. `Port=Mumbai` and
`Port=Chennai` are the **same node**.

### 1b. Behavioral State — annotates nodes/edges, does NOT create nodes

Many forms change *behavior* without changing *structure*: `Country=India` and
`Country=USA` yield the **identical** Port control with a **different option set**. Same
node, different behavior.

We represent behavior as **functional facts**, not enumerated data:

```
BehavioralFact (attached to a Control):
  optionSource:      'static' | 'async-search' | { derivedFrom: controlId }
  optionCardinality: 'small-finite' | 'large-finite' | 'unbounded'
  validation:        { required?: Predicate, format?, range?, custom? }   // may be state-conditional
  constraints:       Constraint[]   // "enabled/required/options depend on X"
  autocomplete:      { source: 'client' | 'server', debounceMs?, minChars? }
```

Crucially, a value-dependent behavior (`Port options depend on Country`) is stored as a
**single functional edge** — `Port.optionSource = derivedFrom(Country)` — **not** as a table
of `(country → ports)`. We learn the *dependency function's existence and shape*, never its
extension. The concrete option for a given record is resolved **at runtime** by the portal
(fill Country from the record → the portal returns that country's ports → type the record's
Port → pick the match).

**Why this doesn't explode:** structural nodes stay a small lattice; behavior is a bounded
set of annotations per control (O(controls)), each detected by probing **two representative
values that differ** and observing whether the child's behavior changed — a constant number
of probes to establish the *edge*, regardless of how many countries or ports exist.

**What we can and cannot learn here (honest):** we learn *that* Port is a function of
Country (→ enforces fill-order + async-wait at runtime). We do **not** learn the full
mapping (nor need to). We can detect *categorical* constraint existence; we cannot, in
general, learn *continuous* rules ("amount > 10 000 ⇒ approval") beyond "amount affects
approval." That boundary is stated in §16.

---

## 2. Control classification → per-class exploration policy (replaces "sample first")

Sampling is not the primitive; **classification** is. Every list/lookup control is first
classified, then explored by a policy that is **deterministic wherever the space is
enumerable** and contract-learning only where it isn't.

| Class | Detection | Policy | Determinism |
|---|---|---|---|
| **Small finite** (static `<select>` / short option list, ≤ ~12) | option-set present in DOM, bounded | **Explore every value**; diff each | Fully deterministic + complete |
| **Large finite** (static, > ~12) | large in-DOM option-set | **Cluster by observed effect**: try values, group by `delta`-hash; stop when the effect-partition is **stable** (K consecutive values add no new effect-class) | Deterministic over *observed effects* (not random) |
| **Async search** (server-backed, options render on type) | input + results appear only after keystrokes | **Do not enumerate** (server-side/unbounded). Probe representative queries derived from the record value (+ a generic probe) to learn the **widget contract (F6)** and detect `derivedFrom` | Contract-learning, not enumeration |
| **Reference data** (Country, Currency — large, non-branching) | large finite + non-branching label semantics | Treat as large-finite **but** short-circuit: if the first K values yield an identical structural signature, conclude "no structural effect" via effect-partition stability | Deterministic via stability criterion |

The upgrade over v1: we never "pick K random values and hope." For enumerable lists we
either explore all (small) or **partition by effect and stop when the partition stabilizes**
(large) — a deterministic termination criterion on observed effects, not a probability. For
async lists we don't pretend to enumerate; we learn the *contract* and the *dependency*.

**Effect-partition stability** is the formal stop rule: maintain the set of distinct
`delta`-hashes seen for a control; stop when K consecutive probes produce no new hash. This
is deterministic given the portal's behavior and is the honest analogue of "we've seen all
the distinct things this control does."

---

## 3. Evidence-based escalation (replaces independence-as-model)

Independence is **not** the model; it is an *emergent outcome* of scoring. Every explored
interaction produces an **impact vector**, and only demonstrated impact earns deeper
exploration.

```
Impact(interaction) = {
  structural:   weighted |added ∪ removed ∪ enabledChanged|
  behavioral:   count of controls whose optionSource/validation/constraints changed
  novelty:      # of affected controls NOT yet in the union model
  confidence:   reproducibility (same interaction → same delta on repeat)
                × specificity (localized effect ≫ global churn/noise)
}
score = w·structural + w·behavioral + w·novelty, gated by confidence ≥ τ
```

- The frontier is a priority queue ordered by `score`.
- A control is **expanded further** (including into *pairwise / conditional combinations*)
  **only if** it demonstrated impact above threshold. Low-impact controls are recorded and
  dropped from expansion — so the k² pairwise pass falls out naturally: it happens only
  among the *few* high-impact controls, never assumed, always evidence-driven.
- `confidence` guards against noise: an effect that doesn't reproduce, or that churns the
  whole page (a re-render, not a real reveal), scores low and is pruned.

This makes exploration **adaptive**: forms with rich conditional logic get more probing where
it matters; flat forms saturate immediately. The old "single-hop then k²" is now a *special
case* of impact-gated expansion.

---

## 4. State transitions

Candidate interactions are enumerated deterministically from the current node's controls
(never from values):

| Interaction | Applied as | Source |
|---|---|---|
| `select-value` | pick option k | each list, per §2 policy |
| `toggle` | flip checkbox/switch | each checkbox/switch |
| `radio/segment` | choose one of a mutually-exclusive group | each group option |
| `tab` / `accordion` | activate/expand | tabs, disclosures |
| `add-row` | materialise a repeatable row | add-affordances (once) |
| `wizard-next` | advance (min-required probe fill) | Next control |

Edge = `{ from, interaction, to, delta, impact }`. Empty-`delta` + low-`impact` ⇒ inert
(recorded, not expanded).

---

## 5. Search strategy

**Best-First over structural nodes, priority = `impact.score`, change-gated, budgeted.**
BFS depth is tracked to compile *minimal* activation paths; DFS/BFS-pure are rejected
(explosion / rollback complexity). Best-First + impact scoring finds the most business-
relevant structure first and degrades gracefully under budget. No LLM in the loop.

---

## 6. Preventing state explosion (consolidated)

1. **Structural nodes only** (§1a) — `∏ → small lattice`.
2. **Behavior as annotation** (§1b) — value-dependent behavior is a functional edge, O(controls), not enumerated.
3. **Classification-driven policy** (§2) — enumerate only where finite/small; cluster-by-effect with a stability stop; never enumerate async.
4. **Evidence-gated expansion** (§3) — only demonstrated impact is expanded; k² among the few active controls, emergent not assumed.
5. **Canonical hashing + dedup + cycle detection** — never re-expand a shape.
6. **Change/impact pruning** — inert interactions abandoned immediately.
7. **Mutually-exclusive collapse** — radio/segment options with equal `delta` collapse.
8. **Budgets + saturation early-stop** — value-first partial results.

**Complexity:** `O( Σ_c policyCost(c) + k² + steps )`, each an O(controls) diff.
`policyCost` = all-values (small), stable-partition (large), few-probes (async). Bounded,
predictable, near-linear in practice.

---

## 7. Dependency & Business-Rule discovery

Dependencies are discovered by **interaction + diff** and stored as **explicit business
rules** — the system learns *logic*, not pages (improvement #6).

Every rule carries **evidence + confidence metadata**, so downstream validation / repair /
self-healing reason about rules **probabilistically**, never as absolute truths:

```
Rule = {
  id, when: Predicate, then: Effect,
  confidence:     number,          // 0..1, from support vs contradiction + reproducibility
  observations:   Observation[],   // supporting probes that confirmed the rule
  contradictions: Observation[],   // probes where the predicate held but the effect did NOT
  evidenceSource: 'exploration' | 'static-analysis' | 'oracle' | 'human'
}
Observation = { probeIndex, interaction, delta, stateHashBefore, stateHashAfter }
              // NO wall-clock timestamps — deterministic ordering via probeIndex
Predicate = { controlId, op: '==' | 'in' | '!=' | 'nonEmpty' | 'checked' | 'set', value? }
Effect    = reveal | hide | enable | disable | require | optional
          | constrainOptions{ target, source: derivedFrom(controlId) | async }
          | setValidation{ target, rule }
```

`confidence` is derived deterministically: `support / (support + contradiction)` weighted by
reproducibility (same interaction → same delta across repeats). A rule with contradictions is
retained (not discarded) with lowered confidence and its counter-evidence — repair and
validation need to see *both* sides. Rules below a confidence floor are surfaced as
"tentative" in the coverage report rather than compiled as hard activation steps.

Examples the engine emits:

- `IF Source == 'External'  THEN reveal(External Person)`
- `IF Hazardous == checked  THEN reveal(IMO Number, UN Number)`
- `IF Country set           THEN constrainOptions(Port, derivedFrom(Country))`
- `IF Port set              THEN constrainOptions(City, derivedFrom(Port))`

`confidence` and `evidence` (the probes that established the rule) are retained. These rules
are the **reusable artifact**, consumed by: recipe generation (reveal-rules → activation
steps), validation (a field appearing that no rule predicted = drift), repair/self-healing (a
broken locator's rule says what *should* be there → guides re-location), and future run-time
assertions (a form violating a learned rule halts).

Structural rules (`reveal/hide/require`) and data rules (`constrainOptions/setValidation`)
are both first-class; the compiler treats them differently (§11).

---

## 8. The pipeline (deterministic front-end, narrow LLM)

```
Explore ─▶ Capture ─▶ Normalize ─▶ Deterministic Inference ─▶ Unified Form Model ─▶ LLM Mapping ─▶ Recipe Compiler
```

- **Explore** (§3–§6): drive the form, collect states + edges + impacts, safely.
- **Capture**: raw per-state control snapshots (extractor).
- **Normalize**: canonical signatures, dedup, stability waits, volatile-attr stripping,
  cross-state control identity resolution (same control across states → one id).
- **Deterministic Inference** (§9): derive everything derivable **without** the LLM.
- **Unified Form Model** (§10): the IR.
- **LLM Mapping**: the *only* AI step — bind CSV columns → control ids and resolve genuine
  semantic ambiguity (two controls that could match one column). No structure, no behavior,
  no rules inferred by the LLM.
- **Recipe Compiler** (§11): lower IR → recipe.

---

## 9. Deterministic Inference Layer (new, pure)

A pure stage that turns normalized exploration output into the UFM. **Everything
deterministic happens here, before the model is invoked.** It derives:

- **Widget contracts** (F6): option container/row + commit, per control.
- **Verification strategies** (F5): read-back mode, phone/mask normalize, combobox
  commit-verify, per widget class.
- **Activation paths**: BFS-shortest interaction sequence that makes each conditional
  control appear (from reveal-rules).
- **Ordering constraints**: topological order from data rules (`Country → Port → City`).
- **Dependency graph**: structural + behavioral edges (§7).
- **Behavioral dependencies**: `derivedFrom`, async source, debounce/minChars.
- **Visibility rules**: the predicate/effect business rules (§7).
- **Repeatable-section semantics**: detect add-row groups, per-row field template, row
  identity scheme (container-scoped locator, §F3/F1), cardinality source (a CSV column count
  or delimiter).
- **Widget classification** (existing) + **required/optional per branch**.

Determinism is the point: the same exploration output always yields the same UFM. The layer
is unit-testable against recorded exploration traces (no live portal).

---

## 10. Unified Form Model (the IR) — versioned contract

The UFM is the **long-term contract** between the learner (front-end) and the Recipe
Compiler (back-end). It carries an explicit **`schemaVersion`** so future learner
improvements don't break existing recipes:

- `schemaVersion` (semver) is bumped on any **breaking** IR change; additive fields are
  minor bumps.
- The **Recipe Compiler declares the `schemaVersion` range it accepts**; a UFM outside the
  range is a **compile error**, not a silent mis-compile.
- Every compiled **recipe records the UFM `schemaVersion` it was compiled from** (provenance)
  — so a recipe can be traced to, and recompiled from, its exact IR contract.
- A stored UFM is a first-class, versioned artifact (like the recipe store, §9.4) — it is the
  thing repair/self-healing/validation reason over; the recipe is a compiled projection of it.

```
UnifiedFormModel {
  schemaVersion: "1.0"                      // the IR contract version (semver)
  portalId, formId, entry: { readySelector, stepGraph }
  controls: Control[]                       // union across all states
  rules:    Rule[]                          // business logic (§7)
  steps:    StepMeta[]                      // wizard/tab structure
}
Control {
  id, locator (F1 chain), widgetClass, widgetContract? (F6), verify? (F5),
  presence:  'always' | { activatedBy: Rule[] }        // conditional, from reveal-rules
  behavior:  BehavioralFact                             // §1b
  repeatable?: { groupId, rowTemplate, cardinalityFrom }
  constrainedBy?: Rule[]                                // data deps (fill-order)
}
```

**Merge/conflict resolution:** union by stable identity; a control observed with different
metadata across states keeps the **union of observations**, each tagged with the *condition*
under which it held (from the edge that changed it). Required-in-any-active-branch ⇒
required for that branch. The UFM is a graph; it is NOT executable.

---

## 11. Recipe Compiler (new back-end)

The UFM is the IR; the **Recipe Compiler** lowers it to the executable recipe. Distinct
phase, deterministic, validating:

1. **Reachability & completeness check** — every *bound* column's control must be reachable
   (has a resolvable activation path); unreachable-but-bound ⇒ **compile error** (fail loud).
2. **Dead-node elimination** — controls with no binding and no structural role are dropped.
3. **Activation insertion** — reveal-rules on the shortest path → ordered `click`/`select`
   activation steps (`idempotent:false`) before their fields.
4. **Execution ordering** — topological sort of steps honoring: activation prerequisites,
   data-dependency order (`Country before Port`), and wizard-step order. Cycle in the
   ordering DAG ⇒ **compile error** (reported, §16).
5. **Widget-contract validation** — each combobox has a contract or an explicit heuristic
   fallback flag.
6. **Repeatable lowering** — row groups → `add-row` activation + per-row templated steps,
   cardinality from the record.
7. **Verification compilation** — attach per-step verify contracts.
8. **Emit** deterministic runtime instructions: a flat, ordered, activation-annotated step
   list + submit + successCheck. **No graph, no rules, no search at runtime.**

The runtime consumes **only** compiled recipes. The rules/graph stay in the UFM artifact
(provenance, repair, validation) but never reach the runtime. This is the clean "compile
once, replay deterministically" contract.

---

## 12. Exploration safety (unchanged intent, restated)

Never submit, never mutate server state, always recover. Submit-control denylist excludes
submit/save/create/confirm from candidates; creation-dialog guard (shipped) cancels new
modals; per-kind reversibility (toggle/tab/accordion/select-restore/add-row-once);
path-replay restore when in-place revert is impossible; optional **isolated throwaway
context** when URL-reachable; per-interaction + global timeouts; **abort** on unexpected
navigation, submit-shaped POST, or ready-selector loss (return partial + flag); read-only
discovery preferred over interaction; only probe values typed and cleared.

---

## 13. Coverage & completion metrics

Reachable controls (+growth curve/plateau) · conditional branches (structural edges) ·
**business rules discovered** · dependency-graph completeness (probed / suspected) · CSV
coverage (mapped/pending/unmatched) · widget-contract confidence (learned vs fallback) ·
exploration depth · **unexplored branches** (budget-dropped) · effect-partition stability per
control · saturation signal.

**Complete** iff frontier empty OR saturated, AND CSV coverage ≥ threshold, AND unexplored
branches = 0. Else **partial + exactly which controls/rules/branches remain** — same honesty
contract as today's gate.

---

## 14. Runtime impact

Design-time only. Compiled into the recipe: activation steps, fill-ordering, widget
contracts, verify contracts, wizard/tab nav, repeatable templates. Runtime replays a flat
ordered list — deterministic, zero LLM, zero portal-specific code, no graph/rules/search.

---

## 15. Implementation roadmap (revised)

**G1 — Structural signature + canonical hash + diff** *(pure)*. `shared/form-state.ts`.
Success: value-invariant hash; reveal → non-empty delta; re-render noise → empty delta. Unit
tests on golden DOM fixtures. Risk: diff noise → volatile-attr stripping + stability wait.

**G2 — Control classification + per-class policy** *(pure + live)*. Classify lists
(small/large/async/reference); implement effect-partition stability. Success: correct class +
deterministic termination on Enquiry's Load-Type (small) vs Country (reference). Risk:
mis-class async as finite → detect by "options only after keystroke."

**G3 — Evidence-based single-hop explorer** (generalize `explore.ts`). Impact vectors,
change/impact-gated, reversible, safe. Success (live Enquiry): Hazardous/Perishable/…, Load-
Type→cargo, Country→Port edges discovered; coverage 39% → higher; zero submits; form intact.
Risk: reversibility of re-renders → assert base-signature restore, else abort branch.

**G4 — Deterministic Inference Layer + Business Rules** *(pure)*. Derive contracts,
activation paths, ordering, rules (predicate/effect). Success: rules match hand-verified
truth (Source→External, Hazardous→IMO, Country⊸Port); unit-tested on recorded traces.

**G5 — Unified Form Model + merge** *(pure)* + LLM mapping over the complete control set.
Success: Enquiry CSV coverage ≥ target (≥70% single-load-type path); merge conflict tests.

**G6 — Recipe Compiler** *(pure)*. Lower UFM → recipe (reachability, ordering, activation,
dead-node elimination, contract validation). Success: dry-run fills a conditional Enquiry
path end-to-end; compile errors on an unreachable bound column. Risk: ordering cycles →
detect + report.

**G7 — Best-First + budgets + 2-hop-on-evidence + metrics/completion report** *(live)*.
Success: bounded interaction count on a large form; partial runs name exactly what's
unexplored. Risk: heuristic misrank → ablation study.

**G8 — Isolated-context exploration + hardened abort** *(optional, strongest safety)*.

Each phase: pure-testable where possible, then one live gate on a real form, stop for
measured evidence before the next.

---

## 16. Self-critique v2 — remaining risks, failing assumptions, forms that defeat it

**Remaining scalability risks**
- **Effect-partition stability can terminate early** on a large list where a structural value
  sits past the stability window (K inert values, then a structural one). Mitigation: raise K
  for branching-suspect labels; try-all within budget for suspects. Residual: adversarial
  ordering. Reported as "not exhaustive."
- **Impact scoring under-ranks delayed/async reveals** (a section that appears 3 s later, or
  after a server round-trip). Mitigation: stability waits + async-aware polling. Residual:
  very slow or event-buffered reveals.
- **Behavioral-edge detection needs two probes that actually differ.** If the two
  representative values happen to share behavior (both countries have ports), we still detect
  the *dependency* (options changed) — but if a dependency only manifests for a rare value, we
  miss it. Residual, reported.

**Assumptions that can fail**
- **Categorical predicates only.** We learn `Source == External`, `Hazardous checked`. We do
  **not** learn **continuous/threshold** rules (`amount > 10 000 ⇒ approval`) beyond "amount
  affects approval." Threshold discovery is an unsolved search problem here — explicitly out
  of scope.
- **Conjunctive conditions** (`A ∧ B ⇒ reveal`) are caught only when both A and B are
  high-impact and get paired; a 3-way conjunction or a conjunct on a low-impact/free-text
  field can be missed. Backstop: coverage gate flags the unmapped column — **loud, not silent.**
- **Reversibility.** Non-reversible re-renders rely on path-replay restore, which can itself
  drift; we abort the branch rather than corrupt the model — losing that branch's coverage.

**Enterprise edge cases**
- **Server-side-only validation** revealed only on submit (which we never do) → unlearnable
  offline; we can compile the recipe but not *validate* those rules without a real submit
  (shadow-mode / a single guarded live submit is the only answer — a business decision).
- **Data-gated sections**: a section that appears only for a *valid* account number / real
  entity we don't possess at learn time → we can't reveal it → reported as unreachable.
- **Cross-form / cross-page business rules**, real-time collaborative forms, forms whose
  structure is recomputed server-side per step.
- **Ordering cycles** (A constrains B and B constrains A) → detected, reported as a compile
  error; no automatic resolution.

**Forms that still defeat the learner**
- CAPTCHA / bot-defense mid-flow; canvas/drawing/signature inputs; drag-and-drop builders;
  cross-iframe widgets with no accessible bridge; OCR-reconciliation flows; anything requiring
  a human decision or real credentials to advance.

**Future research directions**
- **Active learning** to minimize probes (choose the next interaction that maximally reduces
  model uncertainty).
- **Threshold/continuous-rule discovery** via bisection probing for numeric predicates.
- **Oracle bootstrapping**: use an existing Playwright suite as ground truth to pre-seed rules
  and validate inference.
- **Shadow-mode validation**: run compiled recipes read-only against production to confirm
  learned rules before trusting them.
- **Static-analysis assist**: when the SPA bundle is inspectable, mine conditional-render
  predicates directly (a source-level oracle) to complement dynamic exploration.

---

## 17. Verdict

This is a **design-time form compiler**: it explores *structure* (`Σ` not `∏`), captures
*behavior* as bounded functional annotations (not enumerated data), classifies lists to stay
deterministic wherever enumerable, expands only on *evidence of impact*, infers everything
derivable *before* the LLM, encodes dependencies as reusable **business rules**, and lowers a
rich **IR** to a flat deterministic recipe through a **compiler** that validates completeness
and fails loud on anything unreachable.

It is **honest by construction**: it learns the largest tractable class of enterprise forms —
independent conditional sections, value-driven reveals, categorical business rules, data-
dependent lookups, repeatable sections, linear wizards — and it **names precisely** what it
cannot reach (continuous-threshold rules, deep conjunctions, submit-gated/server-only
validation, data-gated sections). It does not claim to solve every form; it claims to be
production-grade for the class it covers and technically honest about the boundary.

**Decisions needing your sign-off before G1:**
1. **"Loud partial over intractable complete"** — categorical rules + evidence escalation;
   miss continuous/deep-conjunctive rules loudly via coverage. *(Accept?)*
2. **Effect-partition stability** as the deterministic stop for large lists (with try-all for
   suspects) instead of probabilistic sampling. *(Accept?)*
3. **IR + Compiler split** — UFM is the artifact of record; recipe is a compiled projection;
   runtime consumes only compiled recipes. *(Accept?)*

On sign-off I'd build **G1 → G2 → G3** and stop for measured evidence at each gate.
