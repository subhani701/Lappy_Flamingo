# why.md — Learning the Voltus portal: the complete flow, A→Z

> **What this file is.** A single reference that explains *why* the learner is built
> the way it is: what the design doc (`RPA-Design.docx`) prescribes, what we learned
> by studying the team's real Playwright automation suite, where the doc fits reality
> and where it is silent, the two concrete defects a live capture exposed, and the
> production-ready capture+map flow we are building as a result. Read this before
> touching `extract.ts`, `form-model.ts`, `coverage.ts`, `explore.ts`, or the recipe
> schema. Dated 2026-07-28.

---

## A. The one-paragraph summary

We automate data entry into login-gated freight portals (`automation.voltusfreight.net`)
by learning a form **once** into a versioned JSON **recipe**, then replaying it
deterministically. The design doc's *principles* (accessibility-first locators, CDP
into the operator's real session, dry-run before submit, human-ratified versioning,
positive success detection) are exactly right for these portals. But the doc's
*concrete learning procedure* — "navigate to the booking form, capture the
accessibility tree" (one snapshot) — was written for simple single-page forms
(CALOGI/Danata). **Voltus forms are state machines**: half the fields don't exist
until you interact (repeatable rows behind Add buttons, sections revealed by toggles,
forms that re-render on a type-select, multi-step Next→Submit wizards). So learning
here **must be active state exploration**, not a snapshot — which is the faithful
realization of the doc's own §2 mandate that the design-time agent *"explores the
flow."* That is the work in progress.

---

## B. The design doc's model (RPA-Design.docx) — what it says

**Three planes (§2), AI on a leash:**

| Plane | When | What | AI? |
|---|---|---|---|
| **Design-time agent** (learner) | Onboarding / after a structural change | *Explores the flow*, identifies fields + submit, emits a versioned recipe | Yes — heavy, exploratory |
| **Run-time monitor** (filler) | Every booking | Executes the recipe deterministically; detects success/failure | **No — pure code** |
| **Self-healing** (fixer) | Only on a detected failure | Diagnoses drift, proposes a patched recipe, retries safe actions, escalates unsafe | Yes — narrow |

**Principles (§1.1):**
- *Claude decides, code acts.* The model is never in the hot path of a booking.
- *Deterministic-first, AI-on-failure.* A saved recipe = zero LLM calls.
- *Heals are proposed, not applied.* A human ratifies before a heal becomes canonical.
- *Positive success confirmation.* Success = a confirmation in the expected shape, **not** the absence of an error (§5.2).
- *Idempotency-aware.* Reads may auto-retry; **submit never auto-repeats** — a double-heal can double-book.

**The learner's five steps (§4.1):**
1. **Attended exploration** — dev logs into a real Chrome over CDP; agent navigates to the form.
2. **Structured snapshot** — capture the **accessibility tree** (roles/labels/states), *not* DOM scraping, *not* pixels.
3. **LLM proposes bindings** — snapshot + DB record schema → draft recipe.
4. **Dry-run validation** — fill the form, **stop before submit**, human eyeballs it.
5. **Human ratifies** → recipe v1 in the versioned store.

**Build note (§4.1):** *"use the accessibility tree, not the DOM… `getByRole`,
`getByLabel` wherever possible."* **Locators are a fallback chain (§3.2):** primary +
ordered fallbacks, accessibility-first, CSS/XPath as the fallback. **CDP attach
(§6.4):** `chrome --remote-debugging-port=9222 --user-data-dir="$HOME/chrome-automation"`,
dev logs in manually, code `connectOverCDP`. The doc even flags the **footgun**: an
open debug port lets *any* local process drive the browser.

---

## C. What we learned from the real Playwright suite (ground truth)

Location: `/home/user-01/Stark/Freight_mobile_dashboards/voltusfreight/automation/playwright/src`
— **383 TS files**, a mature production suite (Leads, Operations, Suppliers, Masters,
Dashboard, Platform…) with reusable widget helpers in `utils/`. We explored it across
four angles. The load-bearing facts:

**C1 — Locator reality (census across all files):**
- `getByRole(...)` **2,231×** (with `{name}` **1,930×**). Roles: `button` 1,043, `textbox` **427**, `option` 145, `combobox` 103, `checkbox` 53, `spinbutton` 25, `radio` 20.
- **There is NO `input` role.** Text = `getByRole('textbox')`, number = `spinbutton`, dropdown = `combobox`. → **Our extractor emitting `getByRole:input` is invalid ARIA and can never match.**
- `getByPlaceholder` 186×, `getByLabel` 151×, `page.locator('css')` 3,249× (attribute selectors, `[data-field]`, `#id`), **xpath 0×**.
- Disambiguation is pervasive: `.first()` **2,997×**, `.filter({hasText})` 794×, `.nth()` 477×, dialog/row scoping. **A bare role/name is rarely unique here.**
- De-facto preference ladder: `getByRole(role,{name,exact})` → `getByLabel` (exact, then `^regex`) → `getByPlaceholder` → `[data-field]`/`#id`/`input[name]` css.
- **Unlabeled fields** (no accessible name) are targeted by **placeholder first**, then `#id`, then `[name]`, then container-class + descendant. Voltus has *many* of these.

**C2 — Success detection reality:** NEVER a URL. Ranked: create-endpoint **2xx** →
dialog goes **`state:"detached"`** (form closed) → **toast** `getByText(/created|success|added/)`
→ status badge / created-name visible. There is **no confirmation-number idiom** here
(that's a CALOGI thing). Submit buttons: `getByRole('button',{name:/^Save$/})` — anchored, never CSS.

**C3 — Widget taxonomy (~29 distinct patterns).** A 2026-04 UI refresh turned most
dropdowns into **input-as-search inside `.popover-container-{fieldId}`**; options render
as `div.cursor-pointer.select-none…` **portalled to `<body>`**, and **commit only on a
real pointer event** (mousedown), verified by *panel-closed + value*. Dominant patterns:
text/number/textarea, native Radix select, custom searchable dropdown, **server-filtered
type-then-pick autocomplete** (poll the debounced list), **segmented `[aria-label]`
toggles** (Mode/Direction/Enquiry-Type), **date pickers** (4 different engines),
checkbox/switch/radio, **repeatable row-groups**, file upload, hierarchical dropdown,
"+ Add New" entity creation. Every helper has a dual new/legacy path, a fallback chain,
**read-back verify**, and prefix-retry for server lists.

**C4 — Data mapping + verify reality:** No auto header→label engine — each script
**hand-wires** CSV column → locator with a typed row shape. Header conventions are
inconsistent (`Title_Case_Underscore` vs `Title Case Spaces`). Read-time **token
substitution** (`__TS__`, `__LEADS_ORG__`, `__AGENT__`) links records across phases.
Repeatable data = **comma-delimited parallel columns in one row**, split in code, then
**clear-to-one-row then add-N**. Their `verifyGate.ts` is just a `STRICT_VERIFY`
throw/warn switch; the positive check (`verifyCreated`) is **existence/toast**, not
per-field value equality — **our read-back-equals-expected verify is strictly stronger.**

**C5 — The two target forms, field-by-field (ground truth):**
- **Contact form** (`CreateContact.ts`): open via `New Contact`. Fields: `Contact Name*`
  (textbox); **Email/Phone/Social are repeatable rows revealed by `add-email` / `add-phone`
  / `add-social` buttons** — each row has a type combobox (`.popover-container-*`) + an
  input; Messaging **Apps are checkboxes nested inside a phone row**; Department/Role are
  comboboxes; Decision Maker / Primary Contact are `getByRole('checkbox',{name})`.
  Submit = `getByRole('button',{name:"Create"})`. Success = toast **"Contact created
  successfully"** or the Create button hidden.
- **Clearance Enquiry** (`CustomerClearanceEnquiryForm.ts`): Mode/Direction/Enquiry-Type
  are `[aria-label="mode-of-shipment-…"]` segmented toggles; **Load-Type selection
  re-renders the form** and reveals a cargo line-item sub-form (FCL/LCL…, its own CSV);
  **Transshipment** checkbox reveals Transit-Port + Remarks; **EXW/Road** swaps POL/POD
  for address textareas; a large **Clearance block** repeats per step; the form is
  **multi-step** (`Next`×N → `Submit`). Success = the form closed (mode toggle gone).

---

## D. Doc vs reality — the honest gap

| Doc assumes (§4.1, §3.1) | Voltus reality (evidence from C5) |
|---|---|
| Fields exist in the initial snapshot | Email/Phone/Social **don't exist until an Add button is clicked** |
| One form state | Load-Type **re-renders** Enquiry; toggles **reveal** fields; **multi-step** |
| Accessibility tree names every field | ~half of fields have **no accessible name** (placeholder/`#id`/`[data-field]` only) |
| Flat `steps[]` array | Need **activation steps** (click-to-reveal), **state-conditional** fields, **repeatable rows** |

**Key point:** this is **not** a deviation from the doc's spirit. §2 already says the
design-time agent *"explores the flow"* (AI *"heavy, exploratory"*) and draws
`Design-time agent ──explores──► Portal`. The doc's *intent* is flow exploration; §4.1's
five concrete steps simply under-specify what "explore the flow" means for a
state-machine form. We are ahead of the doc's **letter** on exactly the dimension it
under-specified, while staying inside its **principles**.

---

## E. What a live capture proved (2026-07-28, Create Contact)

We ran the learner (`npm run learn2`) against the real, never-seen Create Contact form.
It ran end-to-end and exposed two real defects — the value of the test:

- **False 100% coverage.** The gate reported 100% PASS while the draft **failed schema
  validation in the same run**: 6 text fields collapsed onto the identical locator
  `getByRole:input`, and no submit was observed. "100%" meant "unbuildable."
- **Defect 1 — extractor emits `getByRole:input`** (`extract.ts` lines 278–279): when a
  field's best name comes from its **placeholder** (not an on-page label source), the code
  falls through to `getByRole:${role ?? tag}` = `getByRole:input`. Invalid + non-unique.
- **Defect 2 — coverage gate is blind to locator quality** (`coverage.ts`): it counts
  column→step mappings, so duplicate/degenerate locators still score 100%.
- **Defect 3 — capture ran on the wrong state.** We captured the *Opportunity Details*
  page with the repeatable rows unopened, so the real Contact fields (Email/Phone/Social)
  weren't even in the DOM. **No locator fix alone could have worked** — this is the
  state-machine problem, concretely.
- **Environment:** two Chromes were both launched with `--remote-debugging-port=9222`
  (ours + a `Stark-RPA-Final` throwaway), so port ownership *flapped* and the tool
  intermittently attached to the wrong browser — the doc's §6.4 **"footgun"**, live.
  Fixed by killing the rogue Chrome; Playwright now deterministically reaches our tab.

---

## F. The production-ready capture + map flow we are building (General engine)

Chosen scope: **general engine only** — no per-form hardcoding, no importer; the
Playwright suite is *reference/oracle* only. Five components, mapped to our files:

1. **Locator generator** (`extract.ts` + `form-model.ts`) — emit **real roles**
   (input→`textbox`, number→`spinbutton`, select→`combobox`, etc.) and a **fallback
   ladder** per §3.2: `getByRole:{role}[name="…"]` → `getByLabel:…` → placeholder css
   (`input[placeholder="…"]`) → `[data-field]`/`#id`/`[name]`, each **uniqueness-qualified**
   (dialog/row scope, or `.first()`/nth). Kills the `getByRole:input` collapse AND gives
   the healer real fallback chains. *(Runtime resolver in `monitor.ts` `findByRole` must
   also learn `spinbutton`/`radio`/`switch` → native elements, and `resolveOne` must
   handle placeholder/css prefixes — today it only does `getByLabel:`, `getByRole:[name]`,
   and bare css.)*
2. **Coverage = quality gate** (`coverage.ts`) — a step with a duplicate or degenerate
   locator counts as **NOT covered**. "PASS" can never again mean "unbuildable."
3. **Active state exploration** (`explore.ts`) — generally discover & drive affordances:
   `add-*` / "Add X" / `+` buttons (repeatable rows), `[aria-label]` segmented toggles,
   type-selects that re-render, multi-step `Next`. Snapshot each revealed state and
   record the **activation step** that reveals it (this is P3, #30). No hardcoded field
   names — discover by DOM affordance patterns.
4. **Widget strategy set** (`widget-strategies.ts`) — implement the *dominant* real
   patterns: popover-container input-as-search (type → **real pointer-click** option →
   verify **panel-closed + value**), segmented `[aria-label]` toggles, repeatable-row
   clear-then-add-N, date pickers, native Radix select.
5. **Map + verify** (`map-model.ts`, `success-check.ts`, `ratify.ts`) — keep explicit
   column→control binding + token substitution; keep our per-field read-back verify
   (stronger than theirs); adopt their **toast / dialog-detached** success idioms and a
   `STRICT_VERIFY`-style dial.

---

## G. The complete flow, A→Z (how a form goes from unseen to production)

```
0. LAUNCH        Dev starts Chrome with a dedicated debug profile (§6.4):
                 chrome --remote-debugging-port=9222 --user-data-dir="$HOME/chrome-automation"
                 and logs in manually (MFA/captcha = human). ONE Chrome per port.

1. NAVIGATE      Dev opens the target form in that Chrome (logged in).

2. EXPLORE       learn2 attaches over CDP and ACTIVELY drives the form into every
   (design-time)   reachable state — opens repeatable rows, picks re-rendering
                   selects, toggles conditionals, steps Next — capturing a structured
                   snapshot of each state + the activation step that revealed it.
                   [component F3]

3. EXTRACT       Each control → a RawControl with a real ARIA role and a uniqueness-
                   qualified locator LADDER (primary + fallbacks). [F1]

4. CLASSIFY      Deterministic widget class + strategy hint per control
                   (fill / combobox / select-by-click / checkbox / date / …). [F4]

5. BIND (LLM)    The ONLY AI step: map each CSV column → controlId. Everything else
                   is deterministic. [map-model]

6. COVERAGE      Quality gate: every column accounted for (mapped/pending/unmatched),
   GATE            and every step's locator is unique + non-degenerate, else NOT
                   covered. No silent drops, no false PASS. [F2]

7. DRAFT         Emit a draft recipe (steps + submit + readySelector) + the structured
                   model.json (re-mappable without re-capture).

8. DRY-RUN       Fill the live form from the draft, STOP before submit; three-state
   (§4.1.4, §7.3)  read-back verify (✓ / filled-but-unverified / ✗). Human eyeballs it.

9. RATIFY        Human corrects mis-bindings, confirms the submit locator (mandatory),
   (§4.1.5, §9.4)  confirms the drafted successCheck. HARD gate refuses to commit while
                   any required step is unverified. Commit → versioned store
                   (recipes/<form>.vN.json immutable + active pointer). [ratify, recipe-store]

10. RUN          Run-time monitor loads recipe vN, asserts readySelector, resolves each
   (every booking)  locator (primary→fallbacks), fills, submits ONCE (idempotent:false),
                   runs positive success check (§5.2). Zero LLM calls.

11. DETECT       Success = confirmation shape present AND success marker AND no error
   (§5.2)          markers (Voltus: toast / dialog-detached). Anything else = escalate.

12. HEAL         Only on a locator that fully missed. Diagnose (LLM) → gate on
   (§6, on failure)  idempotency + confidence → retry SAFE actions, HALT on submit or
                   low confidence. A failed check with intact locators = BUSINESS error
                   → human queue, NEVER healed. Heal is PROPOSED → human ratifies → v(N+1).

13. CANARY       Dry-run (step 8) runs as a scheduled canary in production; a resolution
   (§7.3)          failure alerts BEFORE a real booking hits a broken recipe.
```

**Safety spine throughout:** submit is `idempotent:false` forever; heals are proposed
not applied; success is proven not assumed; nothing reaches the store without a human.

---

## H. Where we are right now (2026-07-28)

- **Production plan phases A–F done + signed off** (verify gate, offline detection, mock
  submit+faults, trusted submit, real success detection, versioned store). Tests: runner
  70, shared 10, green.
- **Learner:** captures simple labeled forms; **fails honestly** on dynamic ones (the gate
  holds them back). Live Create Contact test found Defects 1–3 above.
- **Now building:** the General engine (F1–F5), starting with the **locator ladder (F1)**
  — the highest-value, fully offline-testable fix — validating against the captured
  `createcontact.model.json` and the Playwright suite's known-correct field maps.
- **Then:** re-run capture live, watch coverage move honestly, then resume **self-healing
  (§6, phase G)**, dry-run canary (§7.3), guarded production (§7.4).

**Reference files:** `Task.md` (detailed journal), `WORKLOG.md` (CEO-shareable),
`LEARNER-V2-DESIGN.md` (state-machine architecture), and this `why.md` (the a→z rationale).
