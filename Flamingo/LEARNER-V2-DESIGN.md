# Design-Time Learner v2 — Active State Exploration

> Status: design proposal (2026-07-27). **Runtime stays 100% deterministic (§2);
> this is design-time only.** Grounded in two real forms: **New Suspect**
> (Source⇒Person, creatable Org autocomplete, CDP comboboxes) and **New Enquiry**
> (button-group Incoterms/Mode/Direction, async POL→City, date picker; 47 CSV
> columns, only 23 captured, 13 mapped by a single-snapshot learner).

## 0. Paradigm shift: a form is a state machine, not a page

The v1 learner photographs the initial DOM once. Enterprise forms are **dynamic
state machines**: what exists in the DOM depends on the values already entered.
A single snapshot therefore captures one state out of many, and the LLM can only
map what that state contained.

> **The learner must discover every reachable UI state before the LLM is called.**
> It should behave like a QA engineer exploring an unknown enterprise app — set a
> value, watch what appears, recurse — and hand the model a *complete* model of the
> form, not a photograph of one state.

Coverage contract (unchanged goal, now enforced): **no reachable control and no
CSV column is ever silently omitted.** If something can't be mapped, the learner
explores to obtain the evidence, or explains the gap — and fails the build if
coverage drops below a threshold.

## 1. Target pipeline

```mermaid
flowchart LR
  A[Open Form] --> B[Active State<br/>Exploration Engine]
  B --> C[Dependency<br/>Graph Builder]
  C --> D[Snapshot Merger]
  D --> E[Widget Classifier]
  E --> F[Unified Form Model]
  F --> G[LLM Mapping]
  G --> H[Coverage Validator]
  H -->|gaps| I[LLM Repair]
  I --> H
  H -->|>= threshold| J[Recipe Generation]
  J --> K[Human Ratification]
```

**Determinism split.** Everything from *Open* through *Unified Form Model*, plus
*Coverage Validator* and *Recipe Generation*, is **deterministic code**. The LLM
does only what needs semantic judgment: **map** columns⇄controls, **resolve**
ambiguity, **explain** uncertainty, and **repair** validation gaps. Interaction
strategy is decided deterministically by the Widget Classifier, never by the model.

## 2. Formal model

### 2.1 State, transition, equivalence

- **State** = the set of currently-**visible interactive controls**. Its identity
  is a **fingerprint**: `hash(sorted(visibleControlIds))`. Crucially, the *values*
  of plain inputs do **not** define the state — only which controls are present do.
  This is what keeps the graph finite and small.
- **Transition** = acting on a *reveal-bearing* control (setting a value / picking
  an option) that changes the visible set: `from --(control=value)--> to`, tagged
  with `revealed[]` and `hidden[]`.
- **Reveal-bearing control** = one whose value changes the visible set (a checkbox,
  radio group, segmented button, select that gates a section). Plain inputs are not
  reveal-bearing and never spawn transitions.

```mermaid
stateDiagram-v2
  [*] --> Base
  Base --> Base_HazY: Hazardous=Yes → +IMO,+UN
  Base --> Base_Sea: Mode=Sea → +POL,+POD,+Container
  Base --> Base_Air: Mode=Air → +Airport,+AWB
  Base --> Base_Road: Mode=Road → +Pickup,+Delivery
  Base --> Base_Perish: Perishable=Yes → +Temperature
  Base_Sea --> Base_Sea_HazY: Hazardous=Yes → +IMO,+UN
```

### 2.2 Data structures

```ts
type StateId = string;      // == fingerprint
type ControlId = string;    // stable synthetic id = hash(role + name + domPath)

interface ControlNode {
  id: ControlId;
  locator: LocatorChain;              // robust, resolver-friendly (role+name first)
  role: string; inputType?: string;
  accessibleName: string; label?: string; section?: string;
  widgetClass: WidgetClass;           // deterministic (§5)
  constraints: { required?: boolean; disabled?: boolean; readonly?: boolean;
                 mask?: string; min?: number; max?: number; maxLength?: number };
  options?: { value: string; label: string }[]; optionCount?: number; async?: boolean;
  visibleInStates: StateId[];         // provenance
  activation?: { control: ControlId; equals: string }[]; // reveal condition(s) (§4)
}

interface FormState { id: StateId; visibleControls: ControlId[];
                      reachedBy: Transition[]; explored: boolean; }

interface Transition { from: StateId; to: StateId;
                       control: ControlId; value: string;
                       revealed: ControlId[]; hidden: ControlId[]; }

interface StateGraph { initial: StateId; states: Map<StateId, FormState>;
                       transitions: Transition[]; }

interface UnifiedFormModel {
  controls: ControlNode[];            // union across all states, deduped by id
  sections: SectionTree;
  submitCandidates: ControlNode[];
  dependency: {
    reveals: { when: { control: ControlId; value: string }; reveals: ControlId[] }[];
    optionLoads: { parent: ControlId; child: ControlId }[];  // Country→POL→City
    mutualExclusive: ControlId[][];    // radio / segmented groups
  };
  states: FormState[];                // provenance for the validator
}
```

### 2.3 The anti-explosion theorem — union coverage, not combination coverage

The naïve fear is `O(2^n)` states. It doesn't happen, because **discovery needs
union coverage, not the Cartesian product**:

> A control `C` revealed by `A=a` appears in **every** state where `A=a`,
> independent of other unrelated controls. So to *see* `C` we need **one**
> representative state with `A=a` — not `A=a` combined with every value of every
> other control.

Therefore exploration cost is `O(Σ branches)` (visit each conditional branch once),
not `O(∏ branches)`. Hazardous=Yes is visited once (reveals IMO/UN); Perishable=Yes
once (reveals Temperature); we do **not** need Hazardous×Perishable.

**Exception — conjunctive reveals** (a control that appears only under `A=a AND
B=b`). These are rare and *detected*, not assumed: if, after single-branch
exploration, a control's `activation` can't be attributed to one edge, the engine
schedules a **targeted** conjunction probe for exactly that pair. Targeted, not
blanket — the explosion never materializes.

## 3. Active State Exploration Engine

```
explore(initialState):
  graph = { states: {fingerprint(initial): initial}, transitions: [] }
  frontier = [initial]
  while frontier and within(budget):
     s = frontier.pop()
     goto(s)                                   # replay path to reach this state
     controls = captureStructured()            # §6 rich nodes for current DOM
     mergeIntoModel(controls, stateId=s.id)
     for c in revealBearing(controls):         # checkboxes, radios, selects, segmented, tabs, accordions
        for v in probeValues(c):               # §7 sampling / mutual-exclusion aware
           before = fingerprint(current)
           act(c, v); stabilize()              # §3.1 wait for quiet
           after  = fingerprint(current)
           if after != before:
              revealed = diffControls(before, after)
              addTransition(s, control=c, value=v, revealed)
              if after not in graph:           # §7 equivalence cache
                 graph.add(after); frontier.push(after)
           revert(c)                            # §9 safety: restore prior value
     s.explored = true
  return graph                                 # → Dependency Graph + Snapshot Merger
```

### 3.1 Stabilization & mutation detection (per action)
After each `act`, wait until the UI is quiescent before fingerprinting:
1. **DOM quiet** — a `MutationObserver` reports no mutations for `T_quiet` ms.
2. **Network idle** — no pending fetch/XHR for `T_net` ms (async option loads).
3. **Animation settled** — bounding boxes stable across two frames (reuse the
   Playwright-style check we already ship for submit).
Only then compute the fingerprint and diff. This is what makes async reveals
(Country→ports) observable rather than raced.

### 3.2 Control interaction archetypes the engine must drive
radio, checkbox, native select, searchable combobox, **segmented / button-group**,
tabs, accordions, wizard "next" pages, expandable panels, modal & lookup dialogs,
dependent dropdowns, autocomplete, async search. Each has a deterministic
`open → read → (choose) → observe → revert` driver; comboboxes reuse the trusted
strategies already built for the runtime.

### 3.3 Stopping conditions
- **Fixpoint** — a full pass adds no new state and no new control (primary).
- **Budget** — max states, max depth, max actions, wall-clock (guard).
- **Cycle / equivalence** — fingerprint cache prevents revisiting equal states.
- **Coverage-satisfied** — optional early stop once every CSV column has ≥1
  candidate control *and* the dependency graph is closed (still prefer fixpoint).

## 4. Dependency Graph Builder (deterministic)

Consumes the transitions. Every edge is **observed evidence**, never inferred:
- **Reveal edges:** `A=a ⇒ reveals[…]` (Source=External⇒External Person;
  Hazardous=Yes⇒IMO,UN).
- **Option-load edges:** `A changes ⇒ B.options reload` (Country⇒POL⇒City;
  Organization⇒Contacts) — detected via the network-settle + option-set-diff signal.
- **Mutual-exclusion sets:** members of one radio/segmented group.
Output feeds recipe **ordering** (activators precede dependents), **conditional**
step generation, and the validator's reachable-set.

## 5. Deterministic Widget Classifier

Runs on the merged controls **before** the LLM. Maps each control to a known
archetype → a fixed `{action, inputTier, strategy, verify}` we already trust. The
LLM never designs interaction.

| WidgetClass | Signals | Recipe encoding |
|---|---|---|
| text / textarea / number | input/textarea, no popup | `fill` / native |
| checkbox / radio-group | role=checkbox/radio | `check` / `select-by-click` |
| native-select | `<select>`+options | `select` |
| aria-combobox | button-trigger + listbox | `combobox` / cdp / verify |
| async-search-select | textbox + async options (POL, City) | `combobox` type→pick / cdp |
| creatable-select | textbox + "Create…" option (Org) | `fill` + `type-and-enter` |
| **button-group / segmented** | N buttons, one active (Incoterms, Mode) | **`select-by-click`** (option = CSV value/prefix) |
| **date-picker** | button opens calendar (Ready to Load) | **`date`** strategy |
| token-input / tree-picker / file-upload / rich-text / grid-editor | structural signals | dedicated strategies (added as encountered) |
| modal-opener / lookup-dialog | opens dialog to pick | `open→pick→confirm` sub-recipe |

The two archetypes Enquiry forces us to add now: **`select-by-click`** and **`date`**.

## 6. Snapshot Merger → Unified Form Model

Deduplicates controls across all visited states into one `UnifiedFormModel` (§2.2)
carrying every control, its widget class, constraints, options, section hierarchy,
**visibility/activation rules**, dependency graph, and per-control **provenance**
(which states it appeared in). **One** artifact goes to the LLM — never a pile of
disconnected snapshots.

## 7. Intelligent exploration strategy (anti-explosion toolbox)

- **Fingerprint equivalence + path cache** — never re-explore an equal state.
- **Reveal-bearing filter** — only controls that change the visible set branch
  exploration; plain inputs are captured but don't recurse.
- **Mutual-exclusion awareness** — a radio/segmented group contributes *siblings*
  (one state per option), never a product.
- **Union-coverage** (§2.3) — one representative per branch; conjunctions only when
  detected.
- **Dropdown sampling** — for huge async lists, sample (first / typed-match / last)
  and record `optionCount`; enumerate fully only if an option is reveal-bearing.
- **Reveal-priority frontier** — expand states that most recently revealed new
  controls first (maximize discovery per action).
- **Cycle detection & budgets** — depth/state/action/time caps; abort cleanly.
- **CSV-guided prioritization** — explore branches the driving row actually uses
  first (guaranteed-relevant), then a light one-hot sweep for the full graph.

## 8. LLM Mapping (narrowed to semantics)

Input: the `UnifiedFormModel` + CSV schema (columns, sample values, which are
populated for the row). The model does **only**:
- map each CSV column → a control (by meaning), or
- emit an explicit `unmatched` entry with a reason,
- resolve ambiguous/duplicate candidates,
- attach business-semantic metadata + uncertainty notes.

Enforced by structured output: `{ steps[], unmatched[] }`, **every column in
exactly one**, every step **cites a control id** from the model (no invented
locators), strategy taken from the classifier. Rules: *never ignore a column; never
guess a locator; mark conditional steps with their activation; explain every gap.*

## 9. Coverage Validator (deterministic gate)

```ts
interface CoverageReport {
  csvColumns: number; reachableControls: number; mappedControls: number;
  unmappedColumns: { col: string; reason: string }[];
  unmappedControls: { id: string; reason: string }[];
  unreachableControls: number; conditionalControls: number;
  coveragePct: number;           // (mapped ∪ justified) / total
  passed: boolean;
}
```
Fails the build if `coveragePct < threshold` (default **95%**) **or** any column /
reachable control is dropped without a reason. Also checks locator resolvability
(in the state where the control exists), widget-contract completeness, and that
each conditional step's activation edge exists in the graph. The report is shown at
ratification.

## 10. LLM Repair (only if required)

For each validation failure, feed the evidence back: *"Column `Currency` unmatched;
nearby controls `[Cargo Value]`; a currency control appeared in state {Mode=Sea};
map or justify."* Iterate (bounded) until coverage passes or the item is flagged for
the human. This is how "explain every gap" is realized.

## 11. Recipe Generation — and a new capability

Emits steps in **dependency order** (activators first) and, critically, **injects
activation steps** the CSV alone can't express:

> If the CSV populates `IMO_Number`, that field only exists under `Hazardous=Yes`.
> The generator reads the dependency graph and inserts a step to **set
> Hazardous=Yes first**, then fill IMO — even though "Hazardous" may not be its own
> CSV column. The runtime already present-gates conditionals (shipped for
> External/Internal Person); v2 adds *deriving the trigger* from the graph.

Conditional controls → `required:false` + explicit `activation:{control,equals}`.
Output is one fully-covered recipe for the existing dry-run + ratify gates.

## 12. Pipeline sequence

```mermaid
sequenceDiagram
  participant E as Explorer
  participant B as Browser (CDP)
  participant G as Graph/Merger
  participant C as Classifier
  participant L as LLM
  participant V as Validator
  participant R as RecipeGen
  E->>B: open form (fresh)
  loop until fixpoint / budget
    E->>B: act(control,value) + stabilize
    B-->>E: mutated DOM
    E->>G: diff → transition + revealed controls
    E->>B: revert(control)
  end
  G->>C: merged controls
  C->>G: widget classes
  G->>L: UnifiedFormModel + CSV schema
  L->>V: {steps[], unmatched[]}
  alt coverage < threshold
     V->>L: gaps + evidence (repair)
     L->>V: revised mapping
  end
  V->>R: validated mapping + coverage report
  R-->>E: draft recipe (activation-ordered)
```

## 13. Component responsibilities

| Component | Deterministic? | Responsibility |
|---|---|---|
| Exploration Engine | ✓ | drive the form into every reachable state, safely |
| DOM Stabilizer | ✓ | detect quiescence (DOM/network/animation) after each action |
| Mutation Detector | ✓ | identify appeared/disappeared controls per action |
| State Fingerprinter | ✓ | canonical state identity + equivalence cache |
| Dependency Graph Builder | ✓ | reveal / option-load / mutual-exclusion edges |
| Structured Capturer | ✓ | rich control nodes (§2.2) |
| Snapshot Merger | ✓ | union → Unified Form Model with provenance |
| Widget Classifier | ✓ | archetype → interaction strategy |
| LLM Mapper | ✗ (LLM) | column⇄control binding + semantics |
| Coverage Validator | ✓ | metrics + threshold gate + resolvability |
| LLM Repair | ✗ (LLM) | close/justify gaps from evidence |
| Recipe Generator | ✓ | ordering + activation-step injection + emit recipe |

## 14. Safety envelope (now first-class)

Exploration drives a **live enterprise app**, so safety is a subsystem, not a note:
- **Never submit / never navigate irreversibly.** Submit + destructive controls are
  denylisted; exploration only performs reversible interactions.
- **Snapshot-and-revert** after every probe; the form returns to a known state.
- **Read-only side effects only** (async option loads are reads); no action that
  persists data.
- **Fresh instance**, budgeted, abortable; a detach/error halts cleanly.
- **Portal allow-list** for autonomous exploration; unknown portals require an
  explicit human "safe to explore" before the engine drives them.

## 15. Critical evaluation — what in the existing design must change

The state-machine model isn't additive; it changes several existing pieces:

1. **`learn.ts` (single-shot) is replaced** by the Exploration Engine orchestrator.
   The "capture once → LLM" flow is retired.
2. **`normalize.ts` / aria-text snapshot is superseded** by the Structured Capturer
   + Fingerprinter. Flat text can't express visibility/activation/provenance.
3. **`map-fields` prompt narrows** — widget-strategy reasoning is removed from the
   LLM (now deterministic); the prompt becomes evidence-cited binding + repair.
4. **Recipe schema extends** — formalize conditional steps as
   `conditional/activation:{control,equals}` (today we approximate with
   `required:false` + a present-gate), and register new strategies (`select-by-click`,
   `date`). This is a real schema change, versioned.
5. **Recipe generation gains activation-step injection** (§11) — a genuinely new
   capability: recipes can set a trigger control to reveal a CSV-populated field.
6. **Runtime is mostly unchanged** (still deterministic) — it already ordered steps
   and present-gates conditionals (the External/Internal Person mechanism
   generalizes). It must now also execute injected activation steps; the
   present-gate + trusted strategies already cover the execution.
7. **Ratify (Step 5) shows the Coverage Report** and a larger recipe; dry-run
   (Step 4) is unchanged in spirit but exercises conditional branches.
8. **Safety moves from a footnote to a subsystem** (§14) because exploration is far
   more active than a single capture.

Net: v2 rewrites the **front half** of the learner (capture→model) and lightly
extends the recipe contract and ratify UI; the **runtime and the dry-run/ratify
gates stay.**

## 16. Implementation phases

| Phase | Deliverable | Kills |
|---|---|---|
| **P0 (now)** | Hand-finish Enquiry draft from the real fixture (readySelector, 5 skipped widgets, bled labels). | today's blocker |
| **P1** | Structured Capturer + Fingerprinter + deterministic Widget Classifier (adds `select-by-click`, `date`). | mapping loss |
| **P2** | Exploration Engine, single-hop (toggle/enumerate, stabilize, diff, merge) + equivalence cache + budgets. | exploration loss (1 hop) |
| **P3** | Dependency Graph + conditional/activation generation + activation-step injection. | ordering + hidden-field loss |
| **P4** | Coverage Validator + threshold gate + LLM Repair loop. | silent omission |
| **P5** | Multi-hop async chains (Country→Port→City), wizards, lookup dialogs, conjunction probes. | deep enterprise forms |

Each phase is independently shippable and raises coverage on its own.

## 17. Limits & open questions (honest ceiling)

100% autonomy has a ceiling; name it rather than pretend:
- **Data-gated states** — reaching some controls needs *valid* data (a real Org that
  loads contacts, a valid port). The explorer can't invent it → **attended assist**:
  the human reaches the state, the engine captures it.
- **Server-validated wizards** — a "Next" page may require a valid prior page. The
  engine fills with sentinels where safe; otherwise attended assist.
- **Non-deterministic async** — retries/waits around option loads; treat "settled"
  as first-class.
- **Selector robustness** — the capturer must emit role+name locators (our existing
  resolver), not brittle DOM paths, or the recipe won't survive re-renders.
- **Explore-time side effects** — even reversible probes can trigger server work;
  the allow-list + revert + read-only rule bound but don't eliminate this.

### TL;DR
Model the form as a **state machine**. Actively explore every reachable state
(union-coverage keeps it `O(Σ branches)`, not `O(∏)`), build a **deterministic
dependency graph** and **widget classification**, merge into **one Unified Form
Model**, let the LLM do only **evidence-cited binding + repair**, and **gate on a
coverage threshold**. Recipes gain **activation-step injection**; the runtime stays
deterministic.

---

# F6 — Widget Contract Learning

## Motivation

The Competitive Intelligence port-picker exposed an architectural gap. The learner
correctly classified `Origin`/`Destination` as `async-search-select` comboboxes, but
the **run-time** still relied on a hardcoded `OPTION_CONTAINERS` list to find the
options — and this portal's port picker renders results in a floating
`div.absolute.bg-background.border-2` panel that matched none of them. Fixing it meant
**patching the run-time** for a new widget shape. That violates "learn once, replay
deterministically": every novel widget = a new run-time patch.

**F6 moves widget-shape discovery into the learning phase.** During `learn2`, the
learner actively *probes* each combobox and records a **Widget Contract** on the step.
The run-time follows the contract; the global heuristics become a fallback only.

## Recipe schema change

`Step` gains an optional `widgetContract`:

```jsonc
{
  "id": "origin",
  "action": "combobox",
  "strategy": "combobox-type-pick",
  "widgetContract": {
    "optionContainer": "[class*=\"absolute\"][class*=\"border-2\"]", // where options render
    "optionRow": "[class*=\"cursor-pointer\"]",                       // the clickable row
    "commit": "click-option"   // click-option | enter-key | double-click | modal-row-select
  }
}
```

`optionContainer`/`optionRow` are raw CSS selectors (used with `querySelectorAll`,
scoped + size-guarded at run time). `commit` names how a choice is finalised. The
field is **optional** — absent ⇒ the run-time uses its global heuristics (see
Migration), so every pre-F6 recipe keeps working unchanged.

## Algorithm (per combobox, during `learn2`, after binding)

1. **Resolve** the control from its learned locator.
2. **Focus** it (trusted click).
3. **Type a safe probe value** — the record's own bound CSV value (guaranteed to
   surface the right option; e.g. "Mumbai" for `Origin`).
4. **Wait** for UI stabilization (server-backed lists settle).
5. **Observe** (in-page): find leaf elements showing the probe text; walk up to the
   nearest *floating* ancestor (`position:absolute|fixed` or `role=listbox|menu|
   dialog|grid`) that is **not** near-full-viewport; collect its row candidates
   (`role=option` / `cmdk-item` / `cursor:pointer`). Emit a serializable
   `WidgetObservation`.
6. **Derive** (`shared/widget-contract.ts`, pure): pick the panel with the most rows
   that isn't the page shell; build a stable `optionContainer` selector (ARIA role →
   semantic class → positioning+chrome token → longest token), an `optionRow`
   selector (role=option → cmdk-item → cursor-pointer → shared class), and the
   `commit` mechanism (rows present → click-option; dialog → modal-row-select; none →
   enter-key).
7. **Restore** the field (clear the probe text; rewrite the original if any).
8. **Persist** the contract onto the control → step (via `assembleSteps`).

The learn/derive split is deliberate: step 5 is the only DOM step; step 6 is pure and
**unit-tested** against synthetic observations (incl. the exact port-panel case).

## Safety constraints (enterprise-live)

- **No submission, ever** during probing.
- **No persistent change**: type → observe → clear (rewrite original). Net-zero.
- **No option is clicked, no Enter, no Escape, no outside-click** — probing must not
  *select* a value or *dismiss the modal form* (an outside-click/Escape closes it).
- **Only the target control is typed into** (focus is on it).
- Works with **repeated rows / dynamic sections**: probes the first instance; the
  contract's selectors apply to every instance (they share widget structure).
- Best-effort: any failure ⇒ `null` contract ⇒ run-time heuristics (never blocks a run).

## Run-time behavior — before vs after

**Before:** `findVisibleOption(value)` searched a **global** `OPTION_CONTAINERS`
selector list; a new widget shape returned "no option" until the list was patched. A
too-broad patch once matched the full-page layout and **closed the modal form**.

**After:** `findVisibleOption(value, contract)` searches `contract.optionContainer`
(rows via `contract.optionRow`) **first**; only if that container doesn't resolve does
it fall back to the global list. A **size guard** drops any candidate spanning >90% of
the viewport (a page shell is never a dropdown), independent of selectors.
`runComboboxStrategy` honours `contract.commit` (`enter-key` presses Enter instead of
clicking an option). The contract flows through both transports (runner Playwright
bridge; extension content-script messages).

## Migration strategy

- **Backward compatible.** `widgetContract` is optional; recipes learned before F6
  (e.g. the committed `suspect`) run unchanged on heuristics.
- **Forward:** re-running `learn2` adds contracts; the versioned store (F) writes a new
  `vN` so old versions are retained. No forced migration.
- `npm run probe -- <portal> <form> [csv]` re-derives + prints contracts live (for
  validation, or diffing after a portal redesign) without re-learning.

## Files

`shared/recipe.ts` (schema + `WidgetContract` type) · `shared/widget-contract.ts`
(pure derivation) · `runner/src/probe-widget.ts` (live probe) · `runner/src/learn2.ts`
(probe loop) · `shared/coverage.ts` (carry onto step) · `extension/monitor.ts`
(`findVisibleOption`/`optionRect`/`clickOption` accept a contract; size guard) ·
`shared/widget-strategies.ts` (`DomBridge` + `runComboboxStrategy` commit) ·
`extension/trusted-input.ts` + `extension/content.ts` + `runner/src/trusted-input.ts`
(thread contract through both transports) · `runner/src/probe-widgets.ts` (`npm run
probe`) · tests `runner/src/widget-contract.test.ts` (14).

## Principle satisfied

**Learn once, replay deterministically, no portal-specific run-time patches for new
widget shapes.** A novel widget is *learned* (probe → contract), not *coded*.
