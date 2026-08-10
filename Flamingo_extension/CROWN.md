# CROWN.md — Own This System

> **This is not a README. This is your personal course.**
> Goal: go from *"Claude built this and I don't fully understand it"* to
> *"I can explain, debug, modify, design, and defend this entire system in a
> senior-level technical interview."*

This document teaches **only what we actually built** — Voltus Freight RPA, a
Chrome-extension-based RPA (Robotic Process Automation) system that fills and
submits real logistics-portal forms. Every claim here was checked against the
real source in this repository. Where I mention a general computer-science
concept that ISN'T in our code, it is explicitly labeled:

> **Background knowledge — not currently implemented in our project.**

Where something is a deliberate engineering choice, a safety rule, an
accident of history, or something you'll definitely get asked about in an
interview, it's labeled:

> **INTENTIONAL DESIGN** · **SAFETY INVARIANT** · **LEGACY / ACCIDENTAL DESIGN** · **INTERVIEW CRITICAL**

---

## How to use this document

Don't read it start to finish in one sitting. Follow the **Learning Roadmap**
below level by level. Each level tells you exactly which files to open on
your own machine, gives you the concept, connects it to our code, and ends
with a "ready to move on when..." checklist. Do the exercises — they force
you into the real files, which is the only way this sticks.

The teaching pattern, repeated throughout:

```
Concept → Simple explanation → Our implementation → Code → Runtime example → Why → Interview question → Exercise
```

---

## My Learning Roadmap

```
Level 0   Browser fundamentals
            ↓
Level 1   Chrome Extension fundamentals (Manifest V3)
            ↓
Level 2   DOM + browser events (the raw material automation manipulates)
            ↓
Level 3   TypeScript as we actually use it
            ↓
Level 4   Whole-system architecture + the three planes
            ↓
Level 5   The Recipe — the contract at the center of everything
            ↓
Level 6   The Learner / Exploration engine (design-time)
            ↓
Level 7   CDP + Playwright (design-time tooling only — NOT the extension)
            ↓
Level 8   Trusted input vs synthetic input (the hardest, most-asked-about part)
            ↓
Level 9   Locators — turning a string into the right element, safely
            ↓
Level 10  Dropdown / combobox / segmented-button-group automation
            ↓
Level 11  Safety architecture + dry-run + verification
            ↓
Level 12  Backend, testing, debugging, and the full codebase map
            ↓
Interview readiness
```

| Level | What you need to know | Files to read | Ready to move on when... |
|---|---|---|---|
| 0 | Browser process model, tabs, JS execution, the DOM, security boundaries | (conceptual — no files yet) | You can explain why a web page's JavaScript can't read another site's cookies, in your own words. |
| 1 | Manifest V3, service workers, content scripts, popup, isolated worlds | `extension/manifest.json`, `extension/src/content.ts`, `extension/src/background.ts` | You can point at the manifest and say what each key does and why. |
| 2 | DOM APIs, events, forms, React controlled inputs | `extension/src/runtime/dom/native-value.ts`, `extension/src/runtime/input/` | You can explain why `input.value = 'x'` sometimes doesn't work on a React page. |
| 3 | The TS features actually used here | `shared/recipe.ts`, `extension/src/runtime/types.ts` | You can read `shared/recipe.ts` top to bottom and explain every type. |
| 4 | The 3-plane architecture, every process boundary | `context.md` (if present), this doc's Part 4 | You can draw the architecture diagram from memory. |
| 5 | Recipe schema, why recipes exist at all | `shared/recipe.ts` | You can hand-write a valid recipe step from memory. |
| 6 | Capture → explore → classify → bind → assemble → dry-run | `extension/src/learn/*.ts`, `shared/form-model.ts`, `shared/coverage.ts` | You can trace one form field from "control on the page" to "step in a recipe." |
| 7 | CDP `Input.*` commands, Playwright's role | `runner/src/trusted-input.ts`, `runner/src/dry-run.ts` | You can explain why the RUNNER uses CDP but the EXTENSION never does. |
| 8 | Native setters, `dispatchEvent`, `isTrusted`, widget strategies | `extension/src/runtime/dom/native-value.ts`, `extension/src/runtime/input/`, `shared/widget-strategies.ts` | You can explain, live, why a combobox needs different handling than a text field. |
| 9 | `getByLabel`/`getByRole` resolution, fallback chains, modal scoping | `extension/src/runtime/locator/`, `shared/locator-ladder.ts` | You can explain the exact bug a bad `activeRoot()` would cause. |
| 10 | Dropdown option-panel discovery, segmented button-groups | `extension/src/runtime/widgets/` | You can explain the "Corporate Offices" incident (see Part 10) without notes. |
| 11 | Submit isolation, actionability, halting, idempotency | `extension/src/runtime/submit/`, `extension/src/runtime/dom/actionability.ts`, `extension/src/runtime/safety/` | You can state every SAFETY INVARIANT in this doc from memory. |
| 12 | Backend routes/storage, test suites, debugging method | `backend/src/`, this doc's Parts 16-18 | You can debug a "field not found" bug using only the trace log. |

---

# PART 2 — Absolute Zero: Browsers and Extensions

## 2.1 What is a browser, really?

**Concept.** A browser (Chrome, in our case) is not one program — it's
several cooperating **processes**. Chrome runs a separate **renderer
process** per tab (roughly), plus one **browser process** that owns tabs,
windows, extensions, and talks to the OS. Each renderer process runs its own
JavaScript engine (V8) and holds its own **DOM** (Document Object Model — the
live, in-memory tree of objects representing the page's HTML) for the page
loaded in that tab.

**Why this matters for automation.** JavaScript running on `voltusfreight.net`
cannot see or touch the JavaScript running on `gmail.com` — different tabs,
different renderer processes, different **JavaScript execution contexts**,
enforced by the browser's **same-origin policy** (a security boundary: two
pieces of script can only freely interact if they share scheme+host+port).
This is WHY a Chrome extension needs a special mechanism (a *content
script*, Part 2.2) to be allowed to reach into a page's DOM at all — normal
web pages can't do it to each other, and neither can arbitrary extension code
without being deliberately injected.

**Key vocabulary, defined once:**

| Term | Definition |
|---|---|
| Tab | One browsing context, backed by (usually) one renderer process |
| Page | The loaded document + its DOM + its running scripts, inside a tab |
| DOM | The tree of live objects (`Document`, `Element`, ...) JS can read/mutate to change what's on screen |
| JS execution context / "world" | A JS environment: its own global object, its own set of variables — two scripts can share a page's DOM but still run in separate worlds (see 2.2's Isolated Worlds) |
| Security boundary | A rule the browser enforces so one page's code can't read/touch another's data by default |

> **Background knowledge — not currently implemented in our project.** We
> never write raw multi-process/IPC code ourselves; Chrome handles all of
> this. We only ever *observe* its consequences (e.g., a content script can't
> see a different tab's DOM).

### Interview Questions — 2.1

**Beginner**
1. What is the DOM?
2. Why can't JavaScript on one website read cookies set by another website?

**Intermediate**
3. Why does Chrome use a separate process per tab (roughly)? What does that
   buy you as a user, and what constraint does it put on an extension author?

**Advanced**
4. If our content script (Part 2.2) runs "inside" the page's tab, why can't
   it just call functions defined by the page's own React app directly? (Answer
   lives in Isolated Worlds, 2.2 — come back to this after reading it.)

---

## 2.2 What is a Chrome Extension?

**Concept.** A Chrome Extension is a bundle of files (JS, HTML, images, and
one required `manifest.json`) that Chrome loads with elevated privileges
compared to a normal web page — it can ask for permission to read tabs, store
data, and (critically) run JavaScript *inside* other pages.

**Manifest V3 (MV3)** is the current extension platform generation. The two
things you must know cold:

1. **No persistent background page.** MV3 replaced the old "background page"
   (a page that stayed open forever) with a **service worker** — a script
   Chrome starts on demand and can kill when idle. This is why our
   `background.ts` persists its state to `chrome.storage.session` instead of
   plain in-memory variables (see Part 4 and `extension/src/background.ts`).
2. **Declarative, narrower permissions.** You declare exactly what you need
   in `manifest.json`; Chrome shows the user what they're granting.

### Our actual manifest, field by field

`extension/manifest.json` (this is the entire file, verbatim):

```json
{
  "manifest_version": 3,
  "name": "Voltus Freight RPA",
  "version": "0.4.0",
  "permissions": ["storage", "tabs", "sidePanel"],
  "side_panel": { "default_path": "review.html" },
  "host_permissions": ["http://*/*", "https://*/*"],
  "action": { "default_title": "Voltus Freight RPA", "default_popup": "popup.html", "default_icon": {...} },
  "background": { "service_worker": "dist/background.js" },
  "content_scripts": [
    { "matches": ["http://*/*", "https://*/*"], "js": ["dist/content.js"] }
  ]
}
```

| Key | What it means in general | What it means FOR US |
|---|---|---|
| `manifest_version: 3` | Use the current extension platform | — |
| `permissions: ["storage","tabs","sidePanel"]` | Chrome APIs we're allowed to call | `chrome.storage` (run state), `chrome.tabs` (send messages to a tab, read its URL), `chrome.sidePanel` (dock the Learning Workspace/Review UI beside the page) |
| `host_permissions: ["http://*/*","https://*/*"]` | Which websites we can inject into / call `chrome.tabs.sendMessage` against | **Every** http/https site — INTENTIONAL DESIGN: any logistics portal, not a hardcoded list (see `popup.ts`'s `resolvePortal`, Part 14) |
| `action.default_popup` | The HTML shown when the toolbar icon is clicked | `popup.html` — the run-time control panel (Part 14) |
| `background.service_worker` | The MV3 background script | `dist/background.js` — the **orchestrator** (Part 4) |
| `content_scripts[0]` | JS auto-injected into matching pages | `dist/content.js`, injected into literally every page — this is where the runtime monitor and the design-time capture code live |

> **INTERVIEW CRITICAL:** notice what's **missing**: no `"debugger"`
> permission, no `"scripting"` permission, no `options_page`. The `debugger`
> permission would enable `chrome.debugger` — full CDP access from inside the
> extension, including genuinely trusted input. We deliberately **removed**
> that path once synthetic input was proven reliable (see Part 8) — a
> smaller permission footprint is safer and doesn't show Chrome's "this
> extension is debugging this tab" banner to the operator.

### Isolated Worlds — why a content script can't just call page functions

**Concept.** A content script runs in the SAME process and can see/mutate the
SAME DOM as the page, but in a **different JavaScript world** — its own set
of global variables, completely separate from the page's own script's
globals. This is Chrome's compromise: full DOM access (so `document.querySelector`
works), zero access to the page's own JS variables/functions (so a hostile
page can't tamper with the extension's code, and vice versa).

```
Chrome
 ├── Extension
 │    ├── Popup            (extension/popup.html + dist/popup.js)
 │    ├── Side Panel        (learn.html / review.html + dist/learn.js / dist/review.js)
 │    ├── Content Script    (dist/content.js — injected into the page, ISOLATED WORLD)
 │    └── Service Worker    (dist/background.js — no DOM at all, MV3 background)
 │
 └── Web Page (the portal, e.g. an Enquiry form)
      ├── DOM               (shared with the content script — same objects)
      ├── React application (its own, separate JS world — content script can't call its functions)
      └── Form controls     (inputs/selects/buttons the content script reads/writes via the DOM)
```

**Why this matters for us:** our automation can freely call
`document.querySelector`, set `.value`, dispatch events — all DOM operations
work across the isolated-world boundary because the DOM itself is shared.
What it CANNOT do is call the page's React component functions or read
React's internal state directly. This is exactly why filling a React input
needs the *native setter + dispatched event* trick instead of "just set
`.value`" — Part 8 is the whole story.

### Popup vs. Side Panel vs. Content Script vs. Service Worker — what we actually have

| Piece | File(s) | Has DOM access to the page? | Has `chrome.*` API access? | Lifetime |
|---|---|---|---|---|
| Popup | `popup.html`/`popup.ts` | No (its own tiny page) | Yes | Closes when you click away |
| Side panel (Learning Workspace / Review) | `learn.html`/`learn.ts`, `review.html`/`review.ts` | No | Yes | Stays open docked beside the tab |
| Content script | `content.ts` (+ everything it imports: `runtime/monitor.ts`, `learn/capture.ts`) | **Yes** — this is the only piece that touches the form's DOM | Limited (`chrome.runtime.sendMessage` only) | Re-injected on every navigation |
| Service worker | `background.ts` | No | Yes (all of them) | Chrome can kill it any time it's idle |

**Messaging is the only way these talk to each other** — none of them share
memory. `chrome.runtime.sendMessage` / `chrome.tabs.sendMessage` +
`chrome.runtime.onMessage` is literally the entire inter-piece communication
mechanism in this codebase. You'll see this pattern everywhere:
`messaging/dom-bridge.ts` and `messaging/learn-bridge.ts` are nothing but
typed wrappers around exactly that.

### Interview Questions — 2.2

**Beginner**
1. What problem does Manifest V3's service worker replace, and what's the
   catch (what can Chrome do to it that the old background page didn't have to
   worry about)?
2. What's the difference between our popup and our content script in terms
   of what each can see?

**Intermediate**
3. Why do we need `host_permissions` for `http://*/*` AND `https://*/*` AND
   a `content_scripts.matches` list that's the same two patterns? What would
   break if we only set one of them?
4. Explain "isolated world" to someone who's never heard the term, using our
   content script as the example.

**Advanced**
5. Why did this project remove the `debugger` permission? What did it give
   up, and what did it gain? (Full answer: Part 8.)

**Scenario**
6. A teammate suggests adding `"activeTab"` permission "just in case." Given
   we already have `host_permissions` for all http/https sites, what would
   `activeTab` actually add? Would you approve the change?

### Exercise
Open `extension/manifest.json` and `extension/src/background.ts` side by
side. Find the one line in `background.ts` that proves the service worker
can be killed and restarted mid-run (hint: search for `chrome.storage.session`
and read the comment above `ActiveRun`).

---

## 2.3 Web fundamentals, taught through our automation code

You said you know React reasonably well, so I'll skip HTML/CSS basics and go
straight to the DOM APIs and event mechanics our runtime actually calls —
this is the material that's genuinely different from "using React" territory,
because we're not writing components, we're **puppeting** someone else's
already-rendered page from outside.

### `document.querySelector` / `querySelectorAll`

**Concept.** Given a CSS selector string, return the first (or all) matching
`Element`(s) in the DOM. This is the browser's built-in "find stuff" API —
no library needed.

**Our code.** `extension/src/runtime/locator/resolve.ts`:
```ts
try {
  return document.querySelector(locator);
} catch {
  return null;
}
```
This is the **fallback** path in `resolveOne` — if a locator string isn't
one of our special prefixes (`getByLabel:`, `getByRole:`, ...), we treat it
as a literal CSS selector. The `try/catch` exists because a malformed
selector string (which CAN happen — a recipe is partly LLM-authored)
**throws a `SyntaxError`**, not returns `null` — that's a real gotcha:
`querySelector` is one of the few DOM APIs that throws on bad input instead
of failing quietly.

> **Interview question:** What's the difference between `querySelector` and
> `getElementById`? Why might a robust locator system prefer accessibility
> selectors (label/role) over raw CSS at all? (Answer: CSS classes/ids churn
> on every redesign; labels/roles are what a human/screen-reader relies on
> and survive far more redesigns — this is literally why `shared/locator-ladder.ts`
> orders `getByLabel` before CSS, see Part 9.)

### `element.value` — and why it's not that simple

**Concept.** For `<input>`/`<textarea>`/`<select>`, `.value` is a property
that reflects/controls what the control currently holds.

**The trap, in our own code's words** (`extension/src/runtime/dom/native-value.ts`):
```ts
// Set a control's value through the prototype's native setter, so frameworks
// that patch the instance's value property (React) still observe the change.
// Assigning `.value` directly updates the DOM but not React's shadow value, so
// it gets reverted on the next render.
```
Plain `element.value = 'hello'` DOES update what's on screen for one instant
— but if the page is a React app, React's own bookkeeping doesn't know that
happened, and the NEXT time React re-renders that input (which can happen
almost immediately), React puts back whatever value it thinks the input
should have. From the outside this looks like "I typed a value and it just...
disappeared." This single fact is the reason a whole third of this codebase
exists (Part 8 is dedicated to it). Don't skim this — it is the single most
interview-critical browser-automation fact in the entire project.

### `dispatchEvent()`

**Concept.** Every DOM element can synthetically fire an event via
`element.dispatchEvent(new SomeEvent(type, init))`. Any listener attached via
`addEventListener` for that event type runs exactly as if a human had
triggered it — **except** the event's `.isTrusted` property is `false`
(Part 8 covers why that matters).

**Our code**, `extension/src/runtime/dom/native-value.ts`:
```ts
export function announce(element: Element): void {
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}
```
Setting `.value` through the native setter changes the underlying value but
fires **no events at all** — a page listening for `input`/`change` (which is
EVERY React-controlled input, via `onChange`) never finds out. `announce()`
is the second half of every value-write in this codebase: set the value, THEN
tell the page a human interacted with it.

### `getBoundingClientRect()` / `getClientRects()`

**Concept.** `getBoundingClientRect()` returns one rectangle: the element's
position+size in the current viewport (`{x,y,width,height,...}`).
`getClientRects()` returns a LIST of rectangles (an element can wrap onto
several lines) — its list is **empty** if the element isn't actually
rendered (display:none, detached, zero-size, or an ancestor is hidden).

**Our code**, `extension/src/runtime/dom/rect.ts`, used as the visibility test
throughout `widgets/` and `safety/`:
```ts
export function rectOfEl(el: Element): DomRect0 {
  (el as HTMLElement).scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
}
```
And the actual visibility GUARD, all over `widgets/dropdown/option-panels.ts`:
```ts
if (el.getClientRects().length === 0) return false;
```
`getClientRects().length > 0` is our project's universal definition of "this
element is actually visible right now" — not `display !== 'none'` (too
narrow), not `offsetParent !== null` (breaks for `position:fixed` elements
like modals — see the comment in `dom/scope.ts`), specifically `getClientRects`.

### `document.elementFromPoint(x, y)`

**Concept.** Given viewport coordinates, return whatever element is actually
rendered on top at that exact point — the same thing a real mouse click at
that pixel would hit.

**Our code**, `extension/src/runtime/dom/actionability.ts`:
```ts
const hit = document.elementFromPoint(x, y);
if (hit && (hit === el || el.contains(hit) || hit.contains(el))) return { x, y };
return null;
```
This is the **hit-test guard**: we computed a click point from a rect, but
rects can be STALE (the page scrolled, something else rendered on top). This
line re-confirms that clicking at `(x,y)` right now would actually land on
the element we intend — never a stray button lurking at the same coordinates.
This exact guard is what makes `controlPoint`/`submitPoint` safe (Part 11).

### `.focus()`, `focusin`/`activeElement`

**Concept.** `element.focus()` moves keyboard focus programmatically.
`document.activeElement` tells you what currently has focus (never `null` in
practice — defaults to `<body>`).

**Our code**, `extension/src/runtime/widgets/read-control.ts`:
```ts
export function focusedInScope(): boolean {
  const active = document.activeElement;
  if (!active) return false;
  const root = activeRoot();
  return root === document ? true : (root as Element).contains(active);
}
```
Used to guard trusted typing — see `shared/widget-strategies.ts`'s
`runComboboxStrategy`: it only types into a field if focus is confirmed
INSIDE the active dialog, "so typing can never leak to the background."

### Pointer/keyboard event sequences

**Concept.** A single "click" a human performs is actually a SEQUENCE of
events: `pointerover → pointerenter → pointerdown → mousedown → pointerup →
mouseup → click`. Widget libraries (Radix, cmdk, MUI) listen for different
events in that sequence depending on their implementation, so dispatching
only `click` misses many real widgets.

**Our code**, `extension/src/runtime/input/synthetic-click.ts`:
```ts
export function synthClickElement(el: Element): void {
  (el as HTMLElement).scrollIntoView({ block: 'nearest', inline: 'nearest' });
  for (const type of ['pointerover', 'pointerenter', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
  }
  (el as HTMLElement).click();
}
```
Full chapter on this in Part 8.

### Interview Questions — 2.3

**Beginner**
1. What does `dispatchEvent` do, and what property distinguishes a
   dispatched event from a real click?
2. Why might `getBoundingClientRect()` return `{width:0, height:0}` for an
   element that's technically "in the DOM"?

**Intermediate**
3. Walk through what happens, step by step, if you run `input.value = 'x'`
   on a React-controlled `<input>` and do nothing else.
4. Why does our code check `getClientRects().length > 0` instead of a CSS
   `display` check?

**Advanced**
5. `elementFromPoint` and `getBoundingClientRect` can disagree — describe a
   real scenario where a rect says "click here" but a hit-test says "no."

### Exercise
In `extension/src/runtime/dom/actionability.ts`, find `controlPoint`. Trace,
line by line, every reason it can return `null` instead of a point. Then find
the ONE caller in `filling/`/`widgets/` (there isn't one directly — it's
consumed through `shared/widget-strategies.ts`'s `runFillStrategy`/
`runComboboxStrategy` via the `DomBridge.controlPoint` method) and explain
what that caller does when it gets `null` back.

---

# PART 3 — TypeScript, Through Our Code

You know some TypeScript already, so this is a tour of the *specific*
features this codebase leans on, each grounded in a real line from
`shared/recipe.ts` (the most important file in the whole system — Part 5) or
`extension/src/runtime/types.ts`.

### `interface` vs `type`

**Concept.** Both describe a shape. `interface` can be extended/merged;
`type` can express unions/intersections/mapped types that `interface` can't.
This codebase's convention: `interface` for plain object shapes,
`type` for unions and derived/computed types.

**Our code:**
```ts
export interface StepResult {           // interface — a plain object shape
  id: string;
  action: Step['action'];
  ok: boolean;
  value?: string;
  note?: string;
  drift?: boolean;
}

export type SuccessResult =              // type — because it's a union
  | { ok: true; phase: 'confirmed'; confirmation: string }
  | { ok: false; phase: 'failed' | 'unknown'; reason: string };
```
(`extension/src/runtime/types.ts`)

### Discriminated unions + type narrowing

**Concept.** A union of object types that all share one "tag" field with
different literal values. TypeScript can narrow the type inside an
`if`/`switch` on that tag — access fields that only exist on ONE branch,
safely.

**Our code**, the `SuccessResult` type above IS a discriminated union on
`ok`/`phase`. Consuming it in `extension/src/content.ts`'s spirit (or anywhere
`checkSuccess`'s result is read):
```ts
const result = checkSuccess(recipe);
if (result.ok) {
  // TS knows result.phase === 'confirmed' here, and result.confirmation exists
  console.log(result.confirmation);
} else {
  // TS knows result.phase is 'failed' | 'unknown', and result.reason exists
  console.log(result.reason);
}
```
This is exactly why `SuccessResult` isn't just `{ ok: boolean; confirmation?:
string; reason?: string }` — that shape would let you accidentally read
`.confirmation` on a failed result and get `undefined` silently. The union
makes that a compile error instead.

Another real one — `background.ts`'s `Message` type is a **13-way**
discriminated union (`{ type: 'LIST_RECIPES' } | { type: 'START_RUN'; tabId:
number; ... } | ...`), and the `switch (message.type)` in `handle()` narrows
each case correctly.

> **Interview question:** why is a discriminated union safer here than one
> big interface with a bunch of optional fields? Give a concrete bug it
> prevents.

### Union types (non-discriminated)

**Our code**, `shared/recipe.ts`:
```ts
export type SuccessResult = ... // (above — discriminated)
export const ACTIONS = ['fill', 'select', 'check', 'click', 'combobox', 'select-by-click'] as const;
export type Action = (typeof ACTIONS)[number];
```
`(typeof ACTIONS)[number]` is a common TS trick: define the values ONCE as a
runtime array (`as const` makes it a readonly tuple of literals, not
`string[]`), then derive the union type FROM it, so the type and the runtime
list can never drift apart. `Action` becomes exactly `'fill' | 'select' |
'check' | 'click' | 'combobox' | 'select-by-click'`.

### `Pick<T, K>`

**Concept.** Build a new type containing only the listed keys of `T`.

**Our code**, `extension/src/runtime/types.ts`:
```ts
export type FillableRecipe = Pick<Recipe, 'readySelector' | 'steps' | 'submit'>;
export type CheckableRecipe = Pick<Recipe, 'successCheck'>;
```
Comment above them explains WHY: *"Both a full recipe and a draft recipe
satisfy these — the monitor only needs the parts it acts on."* `fillForm`
doesn't need to know about `successCheck` or `healingPolicy` — `Pick`
expresses "this function's contract is a strict subset of `Recipe`," which
means `fillForm` also happily accepts a `DraftRecipe` (which has no
`successCheck` at all) since it structurally satisfies `FillableRecipe`. This
is what lets ONE `fillForm` function serve both the ratified-recipe run-time
path and the draft-proposal dry-run path.

### `Record<K, V>`

**Concept.** An object type where every key is of type `K` and every value
is of type `V` — basically "a dictionary."

**Our code**, `extension/src/runtime/input/synthetic-key.ts`:
```ts
const named: Record<string, number> = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46 };
```
And `extension/src/runtime/locator/by-role.ts`:
```ts
const ROLE_SELECTORS: Record<string, string> = {
  button: 'button, input[type="submit"], input[type="button"], [role="button"]',
  heading: 'h1, h2, h3, h4, h5, h6, [role="heading"]',
  ...
};
```

### Optional properties and `undefined` vs missing

**Our code**, `StepResult` above has `value?: string; note?: string; drift?:
boolean`. In `fillForm` (`filling/fill-form.ts`), most steps only set SOME of
these — a click step is `{ id, action, ok: true, drift }` with no `value` at
all, because a click writes nothing. Optional properties model "this field
genuinely doesn't apply here," which is different from "this field is `null`
because something failed."

### `unknown` vs `any`

**Concept.** `any` disables type checking entirely. `unknown` says "this
could be anything — you must narrow it before using it." Our codebase avoids
`any` almost everywhere (the extension's `tsconfig.json` has `"strict": true`).

**Our code**, `fillForm`'s signature:
```ts
export function fillForm(
  recipe: FillableRecipe,
  record: Record<string, unknown>,   // ← unknown, not any
  opts: { dryRun: boolean },
): FillResult {
```
A record's field could be a string, number, boolean — `unknown` forces every
consumer to check/cast before using it, e.g. in `applyStep`:
```ts
if (step.action === 'check') {
  const wanted = Boolean(value);   // explicit narrowing/coercion, not a blind assumption
```

### Type guards (`instanceof`, custom)

**Concept.** A runtime check that also narrows the TS type inside its branch.

**Our code**, `extension/src/runtime/filling/apply-step.ts`:
```ts
if (element instanceof HTMLSelectElement && element.options.length > 0) {
  // TS now knows `element` is HTMLSelectElement here — .options is safe
}
if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
  // TS knows it's one of these two here
}
```
This matters because our functions receive a bare `Element` (from
`resolveOne`) and must safely narrow to the specific subtype before touching
subtype-only properties like `.options` or `.checked`.

### Generics — where they show up

**Concept.** A function/type parameterized over a type variable, so callers
get precise types back instead of `unknown`/`any`.

**Our code**, `extension/src/messaging/dom-bridge.ts`:
```ts
const sm = <T>(message: Record<string, unknown>, fallback: T): Promise<T> =>
  new Promise((resolve) =>
    chrome.tabs.sendMessage(tabId, message, (reply: T) => {
      void chrome.runtime.lastError;
      resolve(reply ?? fallback);
    }),
  );
```
`sm<Rect | null>({...}, null)` at each call site gets back exactly `Rect |
null`, not some generic `unknown` — the ONE generic sender function serves
every message type with full type safety per call.

### Zod: runtime validation AND static types from one source

**Concept.** `zod` lets you define a schema once (`z.object({...})`) that is
BOTH a runtime validator (`schema.parse(x)` throws if `x` doesn't match) and,
via `z.infer<typeof schema>`, a compile-time TypeScript type — the two can
never drift apart because the type IS derived from the schema.

**Our code**, `shared/recipe.ts` (this is the top comment, verbatim):
```ts
// This file defines the shape ONCE, in Zod. From that single definition we get
// both a runtime validator (recipeSchema.parse) and the static types
// (type Recipe). Because two of a recipe's three authors are language models,
// runtime validation is not optional — a malformed recipe drives a real
// browser toward a binding booking.
```
```ts
export const recipeSchema = z.object({ portalId: z.string()..., steps: z.array(stepSchema)..., ... }).strict();
export type Recipe = z.infer<typeof recipeSchema>;
```
> **INTERVIEW CRITICAL:** "two of a recipe's three authors are language
> models" is the entire justification for validating at runtime in a
> TypeScript codebase — TypeScript types are erased at compile time and
> enforce NOTHING once the code is running; an AI-generated JSON blob needs a
> REAL runtime gate, which is what `.parse()`/`.safeParse()` are. Expect to
> be asked "why not just trust the types?" — this is your answer.

### ES Modules, `import type`, barrel files

**Concept.** `import type { X } from '...'` imports ONLY for type-checking —
it's erased completely from the compiled output, so it can never create a
real runtime dependency (no code executes, no bundle size). A **barrel file**
re-exports a curated set of names from several internal files so consumers
have one stable import path.

**Our code** — the entire point of the Tier-1 refactor (see `extension/src/runtime/monitor.ts`):
```ts
export type { FillableRecipe, CheckableRecipe, StepResult, FillResult, SuccessResult } from './types.js';
export { fillForm } from './filling/fill-form.js';
export { probeRecipe } from './filling/probe-recipe.js';
...
```
`monitor.ts` used to be one 1224-line file; it's now a **barrel** that
re-exports the real implementations from `filling/`, `locator/`, `widgets/`,
etc. Every consumer (`content.ts`, `background.ts`, `monitor.global.ts`)
still writes `import { fillForm } from './runtime/monitor.js'` — completely
unaware the implementation moved. `export type {...}` for the pure types,
`export {...}` for the real functions — `verbatimModuleSyntax: true` in
`tsconfig.json` actually **forces** this distinction (mixing them in one
`export` for a type-only name is a compile error), which is why you'll see
them split like that throughout the runtime.

### Interview Questions — Part 3

**Beginner**
1. What's the difference between `interface` and `type` in this codebase's
   convention?
2. What does `import type` do differently from a normal `import`?

**Intermediate**
3. Why does `SuccessResult` use a discriminated union instead of one object
   with optional fields?
4. Explain what `Pick<Recipe, 'readySelector' | 'steps' | 'submit'>` buys us
   that just writing a new interface with those 3 fields wouldn't.

**Advanced**
5. `recipeSchema` gives us both a Zod validator and a TS type via `z.infer`.
   Why is that pairing specifically valuable in a system where an LLM
   authors part of the data?
6. Why is `Record<string, unknown>` the right type for a "record" of form
   data, rather than `Record<string, string>`?

### Exercise
Open `shared/recipe.ts`. Find every place `z.infer<typeof ...>` is used to
derive a type. List all of them. Then find one place elsewhere in the
codebase where one of those derived types is imported with `import type`
(not a plain `import`) and explain why that specific import didn't need to be
a value import.

---

# PART 4 — The Whole Architecture

## 4.1 What we actually built, in one sentence

> A Chrome extension that runs **inside the operator's own logged-in browser
> tab** (no separate automated browser, no login automation) and fills+submits
> logistics-portal forms by replaying a **recipe** — a versioned, human-approved
> JSON contract describing exactly how to find and drive each field — while a
> separate, offline design-time pipeline (partly AI, partly deterministic)
> produces that recipe by watching the form once.

## 4.2 The real architecture diagram

```
Operator's Chrome
 │
 ├── logs into the portal manually (this extension NEVER automates login)
 │
 ├── Popup (popup.html/ts) ───────────┐
 │     "run a recipe" control panel   │
 │                                    │  chrome.runtime.sendMessage
 ├── Side panel                       │
 │   Learning Workspace (learn.*)     │  (async request/response,
 │   Review dashboard (review.*)      │   background is the ONLY
 │        │  fetch() directly to      │   piece that talks to the
 │        │  the backend for ratify   │   backend for RUN-TIME flows;
 │        ▼                          │   review.ts/learn.ts's ratify
 │   Backend (Express, :4000) ◄──────┘   talk to backend directly)
 │        │
 │        ├── routes/recipes, records, record-schema, proposals, design-time
 │        ├── services/* (model.ts → Gemini; proposal-store.ts → JSON files;
 │        │               recipe-store.ts → versioned JSON files on disk)
 │        └── portals/<portalId>/{recipes,proposals,data}/*.json|*.csv
 │              (NOT a database — flat files, see Part 18)
 │
 ├── Background service worker (background.ts)
 │     the ORCHESTRATOR — only piece that calls the backend AND
 │     can message the content script. Owns run state
 │     (chrome.storage.session, survives the worker being killed).
 │
 └── Content script (content.ts) — injected into the portal tab
       │
       ├── extension/src/runtime/  → the DETERMINISTIC RUN-TIME (Part 8-11)
       │     fillForm / probeRecipe / readBack / submitRecipe / checkSuccess
       │     locator resolution, widget handling, synthetic input, safety guards
       │     — pure DOM code, ZERO AI, ZERO chrome.* APIs, ZERO network calls
       │
       └── extension/src/learn/    → the DESIGN-TIME LEARNER (Part 6)
             capture.ts (DOM extraction) + structural.ts (exploration)
             driven by learn/orchestrator.ts (via background.ts)
             ↓
       Portal's real DOM / React app / form
```

A separate, standalone package — `runner/` — duplicates a Playwright/CDP
version of the design-time tooling ("the developer tool for onboarding
portals," per its own `package.json` description). It is **not part of the
shipped extension** and is not injected anywhere at run time; it's a
CLI toolbox a developer runs locally against a Chrome instance started with
`--remote-debugging-port` to onboard a NEW portal or debug a stubborn one.
Full treatment in Parts 6-7.

## 4.3 Every boundary, explained

| Boundary | Mechanism | Why it exists |
|---|---|---|
| Extension ↔ web page | Content script + isolated world (Part 2.2) | Chrome's security model — no other way to reach page DOM |
| Popup/panel ↔ background | `chrome.runtime.sendMessage` | Different pieces, no shared memory (Part 2.2) |
| Background ↔ content script | `chrome.tabs.sendMessage` | Same reason — background has no DOM access at all |
| Background/panels ↔ backend | plain `fetch()` over HTTP to `localhost:4000` | The backend is a normal Express server; nothing extension-specific about reaching it |
| Backend ↔ storage | Synchronous Node `fs` calls against `portals/<id>/...` JSON/CSV files | **Deliberately no database** — see Part 18 for the honest reasoning |
| Runtime ↔ browser DOM | Direct DOM API calls (`document.querySelector`, `dispatchEvent`, ...) | The content script already IS in the page; no transport needed |
| Runtime ↔ Playwright/CDP | **Only inside `runner/`.** The shipped extension never uses CDP. | See Part 7 — CDP is a *design-time developer tool* concern, not a production one |
| Design-time ↔ run-time | They share `shared/recipe.ts` (the contract) and `shared/widget-strategies.ts` (the interaction strategies) but run at completely different times, on completely different UI surfaces | This is THE three-plane split — Part 4.4 |
| AI ↔ deterministic runtime | AI (Gemini, via `backend/src/services/model.ts`) is called **only** from design-time backend routes (`/map-model`, `/map-fields`, `/classify-widget`, `/strategy-overrides`, `/sample-values`, `/explore-suggest`). The run-time (`extension/src/runtime/`) makes **zero** network calls and has **zero** AI dependency. | SAFETY INVARIANT — see 4.4 |

## 4.4 The Three-Plane Architecture — INTERVIEW CRITICAL

This is the single most important architectural idea in the whole project.
You should be able to explain it in under two minutes, unprompted.

### Plane 1 — Design-time learner (AI-assisted)

**What it does.** Given a live, never-seen-before form, produce a **draft
recipe** — a proposal, not yet trusted — by capturing the form's controls,
exploring what other controls appear under different states, classifying
each control deterministically, and asking an LLM to do only the ONE thing a
human would find tedious and a machine can get right most of the time:
*bind a data column to the right control* (or, in the default CSV-free mode,
skip even that — see `shared/self-schema.ts` in Part 6).

**Why AI is used HERE specifically.** Binding "which record field goes in
which box" from natural-language labels is exactly the kind of fuzzy
judgment call LLMs are good at and hand-written rules are bad at (every
portal names things differently). Everything ELSE in this plane —
classifying a widget's type, assembling steps, computing coverage — is
**deterministic on purpose** (see `shared/form-model.ts`'s
`classifyControl`, `shared/coverage.ts`'s `assembleSteps`): the model decides
WHICH column fills WHICH control; it never decides HOW to drive that control.

**What information the AI receives.** Never raw page HTML. It receives an
already-classified, already-structured description: control ids, accessible
names, widget classes, available options, and (only if a CSV was explicitly
supplied) the record's column list. See `backend/src/services/map-model.ts`
and `map-fields.ts`.

**What it produces.** A `DraftRecipe` (validated against `draftRecipeSchema`
from `shared/recipe.ts`) wrapped in a `Proposal` (`backend/src/services/proposal-store.ts`),
with `status: 'proposed'`. **Nothing is live yet.**

**Why AI does NOT continuously control production execution.** Because an
LLM is non-deterministic, can hallucinate a locator or a wrong action, and
has no hard safety guarantees — none of which is acceptable for a system that
clicks real "Submit" buttons on real bookings. The design intentionally
confines every AI call to a **reversible, human-reviewed, dry-run-only**
context.

### Plane 2 — Runtime (deterministic, zero AI)

**What it does.** Replays an already-**ratified** recipe against the live
form: resolve each locator → apply the value (or hand off text/combobox
fields to the trusted-input strategies) → read back what actually stuck →
(only if every step held) click submit once → verify success.

**Why deterministic.** SAFETY INVARIANT: the exact same code path runs every
time for the same recipe+data. No network call, no model call, nothing that
could behave differently between two runs of the identical input. This is
what makes the system auditable and testable — `extension/src/runtime/`
literally has zero imports of anything network- or AI-related (verify this
yourself: `grep fetch extension/src/runtime/**/*.ts` returns nothing outside
the design-time `learn/` folder).

**How recipes are replayed / locators resolved / fields filled / verification
/ submission work.** Each gets its own full chapter: locators = Part 9,
filling & widgets = Part 8 & 10, verification & submission = Part 11.

### Plane 3 — Self-healing / diagnosis

> **Honesty callout — this plane is NOT BUILT.** Per the project's own
> `context.md`: *"Run-time monitor / replay — BUILT. Self-healing — NOT
> BUILT (this is the main remaining gap)."* Everything below is the
> INTENDED design, not shipped code — treat it as "what we'd build next,"
> not "what exists."

**Why healing is separated from filling at all (by design).** A recipe can
fail for two very different reasons: (a) the portal genuinely rejected the
booking — a *business error* (bad data, expired session) that must go to a
human queue and NEVER be auto-retried differently, or (b) a locator no longer
resolves because the portal's markup changed — *locator drift* — which is a
candidate for automatic repair. `shared/success-check.ts` already has the
classifier for this distinction:
```ts
export type FailureClass = 'business-error' | 'locator-drift';
export function classifyRunFailure(allRequiredLocatorsResolve: boolean): FailureClass {
  return allRequiredLocatorsResolve ? 'business-error' : 'locator-drift';
}
```
This function exists and is tested — it's the ONE piece of the healing plane
that's actually implemented, because it's needed by the runtime's own
verification logic regardless of whether healing itself exists yet.

**What CAN be diagnosed (by design, not yet built):** a broken locator, given
its fallback chain and the fact that `resolveChain` already tells you whether
a fallback was needed (`usedFallback` on every `StepResult` — this field is
literally the drift signal a healer would consume).

**What must NEVER be auto-healed** — from `shared/recipe.ts`'s own schema:
```ts
neverAutoHeal: z.array(z.string()).refine((targets) => targets.includes('submit'), {
  message: 'neverAutoHeal must include "submit" — a broken submit locator halts, never heals',
}),
```
This is enforced **at the schema level** — a `healingPolicy` that doesn't
list `"submit"` in `neverAutoHeal` literally fails Zod validation. You cannot
even construct a valid `Recipe` that allows auto-healing the submit locator.

**Why submit is safety-sensitive** — full treatment in Part 11, but the
one-sentence version: submitting is the only **non-idempotent, real-world**
action in the whole system (it books a real shipment); every other action
(filling, clicking, exploring) can be repeated safely.

### The 5-minute version, if asked to explain this live

> "We split the system into three planes. Design-time is where AI runs — it
> watches a form once, classifies its controls deterministically, and uses
> an LLM only for the one genuinely fuzzy judgment call, matching data
> columns to controls. That produces a draft that's queued for a human to
> approve — nothing executes against a real form yet. Once approved, it
> becomes a versioned recipe, and from that point on, running it is a
> completely deterministic replay — zero network calls, zero AI, same code
> path every time, which is what makes production behavior predictable and
> testable. The third plane, self-healing, would let the system notice when a
> locator broke and try alternates automatically, but it's explicitly
> designed with hard boundaries: it would never be allowed to touch the
> submit action, because that's the one irreversible, real-world step, and a
> business-logic failure — a bad booking — must always go to a human, never
> be silently retried."

### Interview Questions — Part 4

**Beginner**
1. Name the three planes and one sentence for each.
2. Which plane makes network calls? Which plane never does?

**Intermediate**
3. Why is control classification deterministic while column-binding uses an
   LLM? What would go wrong if it were the other way around?
4. What is the difference between a "business error" and "locator drift,"
   and why does that distinction matter for what happens next?

**Advanced**
5. The `neverAutoHeal` schema refinement enforces a safety rule at the type
   level rather than in application logic. What's the advantage of that,
   specifically?
6. If you were asked to build Plane 3 next, what's the FIRST piece of
   infrastructure you'd reuse from the existing runtime rather than build new?
   (Hint: what does every `StepResult` already carry that a healer needs?)

**Scenario**
7. A run fails: three required steps didn't verify, but all three locators
   resolved successfully and the values were applied and read back correctly
   — the portal just displayed a "duplicate booking" error after submit. Which
   plane handles this, and what should NOT happen automatically?

### Exercise
Find every file under `extension/src/runtime/` that imports from `shared/`
or the `chrome` global for anything OTHER than types. (Hint: there should be
close to zero network/chrome-API usage — confirm this yourself instead of
taking this document's word for it.)

---

# PART 5 — The Recipe System, From Zero

## 5.1 What is a recipe, and why do we need one?

**The problem.** Every logistics portal is a different React app with
different field names, different widgets, different quirks. You could:

- **(a) hard-code automation per portal** — write bespoke code for each
  portal's exact DOM. Doesn't scale; every portal update breaks bespoke code
  silently.
- **(b) re-run an AI against the live page on every single execution** —
  slow, expensive, non-deterministic, and (worst of all) unauditable: you
  could never prove two runs did the same thing.
- **(c) learn the form ONCE, write down exactly what was learned as data, and
  replay that data deterministically forever after** — this is what we did.

A **recipe** is that "written down" data: a portable, versioned, JSON
description of one portal form — where its ready-marker is, what each field's
locator+action+fallbacks are, how to click submit, and how to know if it
worked. `shared/recipe.ts`'s own comment calls it *"the single most important
artifact... the contract between the three planes."*

```
Portal            (the website — e.g. Voltus Freight's Enquiry form)
  └── Form         (one specific dialog/page within the portal)
       └── Control  (one field/button on that form — a text input, a select, ...)
            └── Locator  (a string describing HOW to find that control's element)
                 └── Action    (what to DO to that control: fill/select/check/click/combobox/select-by-click)
                      └── Data  (the record's value for this field, at run time)
                           └── Recipe   (ALL of the above, for every control, as one JSON document)
                                └── Runtime  (the code that reads a recipe and does the work)
```

## 5.2 A real recipe, field by field

This is the actual Zod schema from `shared/recipe.ts` — the recipe's shape is
defined ONCE here and everything else (`Recipe` type, runtime validation)
derives from it (see Part 3's Zod section).

```ts
export const recipeSchema = z.object({
  portalId: z.string().regex(/^[a-z0-9-]+$/),
  version: z.number().int().min(1),
  createdBy: z.enum(['design-agent', 'heal', 'human']),
  createdAt: z.string(),
  entryUrl: z.union([z.string().url(), z.literal('')]),
  readySelector: locatorSchema,
  steps: z.array(stepSchema).min(1),
  submit: submitSchema,
  successCheck: successCheckSchema,
  healingPolicy: healingPolicySchema,
}).strict();
```

| Field | What it's for | Interview-worthy detail |
|---|---|---|
| `portalId` | Which portal this recipe belongs to | Regex-enforced lower-case slug — no ambiguity in file paths (`recipe-store.ts` uses it directly as a directory name) |
| `version` | Monotonic version number | Recipes are **append-only, immutable per version** — `runner/src/recipe-store.ts`'s `commitRecipe` refuses to overwrite an existing version file |
| `createdBy` | `'design-agent' \| 'heal' \| 'human'` | Provenance — who/what produced this exact version. `'heal'` exists in the type even though the healing plane isn't built yet (Part 4.4) |
| `entryUrl` | Where to start (or `''` while still a draft) | `z.union([z.string().url(), z.literal('')])` — a real URL OR explicitly empty, nothing else |
| `readySelector` | "Proves the form actually loaded" before touching anything | SAFETY INVARIANT — `fillForm` refuses to type into a page still assembling itself |
| `steps` | One entry per field/button, `min(1)` — can't have an empty recipe | The bulk of the document — see 5.3 |
| `submit` | The ONE binding click, kept structurally separate from `steps` | `idempotent: z.literal(false)` — see 5.4, this is enforced by the type system itself |
| `successCheck` | How to prove the submit actually worked | Part 11 |
| `healingPolicy` | What a (future) healer may/may not do | Part 4.4 |

### 5.3 One step, field by field

```ts
{
  id: 'gross-weight',
  bindsTo: 'grossWeight',
  locator: { primary: 'getByLabel:Gross Weight', fallbacks: ['#grossWeight', 'input[name="weight"]'] },
  action: 'fill',
  idempotent: true,
  required: true,
  inputTier: 'native',
}
```

| Field | Meaning | Notes |
|---|---|---|
| `id` | lower-kebab-case identifier, e.g. `'gross-weight'` | Regex-enforced (`/^[a-z0-9][a-z0-9-]*$/`) |
| `bindsTo` | which record field's value goes here | Mutually exclusive with `activateWith` (enforced by `superRefine`, see below) |
| `activateWith` | a FIXED value used to re-create a conditional state (e.g. select "Hazardous" so a cargo sub-form appears), instead of a record value | See 5.5 |
| `locator` | `{ primary, fallbacks: [] }` | Part 9 covers resolution in depth |
| `action` | one of `ACTIONS = ['fill','select','check','click','combobox','select-by-click']` | Part 8/10 cover each |
| `idempotent` | can this step run twice with no bad effect? | For steps: `z.boolean()` (not literal `false` — most field-writes ARE safely repeatable) |
| `required` | default `true` — if `false`, a miss is a normal *skip*, not a failure | Used for conditional fields (External vs Internal Person, etc.) |
| `inputTier` | `'dom' \| 'native' \| 'cdp'` — decided at LEARN time, replayed unchanged | Part 8 — the whole point of this field |
| `strategy` | names a shared widget recipe (e.g. `'type-and-enter'`) | Part 8/10 |
| `verify` | `{ readBack: 'value'\|'text', match: 'exact'\|'contains'\|'prefix', normalize: 'none'\|'digits'\|'phone' }` | Required for `combobox` steps — Part 8 |
| `widgetContract` | learned `{ optionContainer, optionRow?, commit }` | Part 10 — "F6" |

**The validation that makes this SAFE, not just typed** — `stepSchema`'s
`superRefine`:
```ts
if (isValueAction && !hasBind && !hasActivate) {
  ctx.addIssue({ message: `action "${step.action}" must have a bindsTo ... or an activateWith ...` });
}
if (hasBind && hasActivate) {
  ctx.addIssue({ message: 'a step has either bindsTo ... or activateWith ..., not both' });
}
if (step.action === 'combobox' && step.verify === undefined) {
  ctx.addIssue({ message: 'combobox steps must declare a verify {readBack, mustMatch}' });
}
```
This is the same "runtime validation, not just types" story from Part 3 —
none of these rules are expressible as plain TS types, only as runtime
predicates, which is exactly what Zod's `superRefine` is for.

### 5.4 Submit — why it's a completely separate field, not just another step

```ts
const submitSchema = z.object({
  locator: locatorChainSchema,
  idempotent: z.literal(false),   // ← LITERAL false, not boolean
}).strict();
```
`z.literal(false)` means a `Recipe` claiming its submit IS idempotent **fails
to parse** — not a lint warning, a hard construction failure. > **SAFETY
INVARIANT.** Comment in the source: *"§3.3/§10.2: one attempt, never
repeated."* This single line is why `submit` isn't just `steps[]` entry with
`action: 'click'` — the type system itself refuses to let anyone mark
submission as safe-to-repeat.

### 5.5 Duplicate-locator detection — a mechanical bug-catcher

```ts
function duplicateLocatorIssues(steps) {
  const seen = new Map<string, string>();
  ...
  if (owner !== undefined) {
    issues.push({ message: `duplicate locator "${step.locator.primary}" — also used by step "${owner}" ...` });
  }
}
```
Two steps resolving to the SAME element is always a bug (the project's real
example: POL and POD both matching the placeholder "Country, Port, Airport").
This is checked at schema-validation time, on both `Recipe` and `DraftRecipe`
— you never get to a live browser before this class of bug is caught.

### 5.6 `DraftRecipe` — what the learner is allowed to produce

```ts
export const draftRecipeSchema = z.object({
  portalId, entryUrl, readySelector, steps, submit,   // same fields
  // deliberately MISSING: successCheck, healingPolicy, version, createdBy, createdAt
}).strict();
```
Comment: *"The model proposes only what it can see... It does NOT propose:
successCheck (lives on the confirmation page, not the booking form),
healingPolicy (a safety decision, set by us), version/createdBy/createdAt
(provenance, stamped by us)."* > **INTERVIEW CRITICAL** — this is a concrete,
schema-enforced example of "never let the untrusted producer set the safety
fields." The AI literally cannot author a `healingPolicy` even if it tried —
the shape doesn't have room for one until a human (`ratify.ts` /
`proposal-store.ts`'s `ratifyProposal`) adds it.

### Interview Questions — Part 5

**Beginner**
1. What are the four fields the run-time actually needs (`FillableRecipe`)
   vs. the three extra fields only a full `Recipe` has?
2. Why is `steps: z.array(stepSchema).min(1)` instead of allowing an empty array?

**Intermediate**
3. Explain why `bindsTo` and `activateWith` are mutually exclusive, with a
   concrete field example for each.
4. What's the difference between a step being `required: false` and a step
   whose locator has no `fallbacks`?

**Advanced**
5. Why is duplicate-locator detection done at the SCHEMA level (Zod) instead
   of at run time when the collision would actually cause a bug?
6. Design question: if you had to add a NEW action type (say, a file-upload
   step), what would you have to touch — schema, run-time, both? Walk through it.

### Exercise
Hand-write (on paper or in a scratch file) a complete, valid `Step` object for
a checkbox field called "Hazardous Materials" bound to a record field
`isHazmat`. Then find `shared/recipe.test.ts` and see if a similar case is
already tested — compare your version to the schema's actual constraints.

---

# PART 6 — The Learner / Exploration Engine

## 6.1 What problem are we solving?

**Why can't we just ask an AI to look at a webpage once?** Two reasons:

1. **A form is a state machine, not a static page.** Fields appear and
   disappear based on other fields (pick "Hazardous" → a cargo sub-form
   appears). A single screenshot/DOM snapshot only shows ONE state. If you
   never *interact* with the form, you never learn about fields that live
   behind a toggle.
2. **Trusting an AI's one-shot read of raw HTML for BOTH "what actions to
   take" and "which of my exact database columns goes where" compounds two
   unreliable guesses.** So this system splits the job: a **deterministic**
   pass discovers structure and classifies it correctly (rule-based, testable,
   provably correct), and the LLM is used for exactly one narrow, genuinely
   ambiguous decision (Part 4.4).

## 6.2 The pipeline, end to end (from `orchestrator.ts`'s own header comment)

```
capture
  ↓  (F3 reveals + G3 structural rules)
explore
  ↓
classify
  ↓  (self-schema by default; LLM column-bind only if a CSV is supplied)
BIND
  ↓  (F6)
probe widget contracts
  ↓
assemble + coverage gate
  ↓  (only if sample values exist)
dry-run fill/read-back
  ↓
POST a PROPOSAL
```
Header comment, verbatim: *"It NEVER submits and NEVER commits a live
recipe — the proposal is queued for a human to ratify."* Everything below
maps ONE piece of this pipeline to real files.

## 6.3 Capture — `extension/src/learn/capture.ts`

**What is "capture"?** Reading the CURRENT state of the DOM into a list of
structured `RawControl`s — no interaction yet, just "what's on the page right
now." Runs entirely inside the content script (pure DOM, no `chrome.*`, no
network — same discipline as the runtime).

**`formRoot()`** — scoping (not exported): picks the open `[role="dialog"]`
if there is one, else the ancestor of the submit-shaped button that also
holds a heading. Comment: *"capturing the whole document grabs the
background's fields"* — same lesson as Part 9's `activeRoot()`.

**`captureRawControls(): RawControl[]`** does THREE passes, each looking for
a different shape:
1. **Button-groups** — clusters of ≥3 short-labeled option buttons
   (Incoterms-style). Excludes dropdown triggers explicitly — the code
   comment describes a REAL bug this guards against: *"A trigger showing its
   current value ('DEV - development') clustered with a toggle and an action
   ('Validate Connection') produced a fake group that, when driven, opened a
   dropdown and occluded the whole form."*
2. **Tile-groups** — clickable non-form elements that look like selectable
   tiles.
3. **Standard controls** — the broad selector sweep, gathering
   `accName`/`proximityLabel`/`sectionOf`/`groupOf`/`containerClassOf`
   evidence per control.

All three passes funnel into **`fuseControls`**, which calls
`shared/name-resolver.ts`'s `resolveName`/`disambiguate` and
`shared/locator-ladder.ts`'s `buildLocatorChain`/`disambiguateDuplicateLocators`
— turning raw, messy multi-source evidence into ONE confidence-ranked name
and an ordered locator chain per control. (Locator chains: Part 9.)

**`discoverTriggers(): Trigger[]`** — this is F3, "reveal-affordance
discovery." Two strategies:
1. A broad `+`/"Add"/toggle-keyword scan.
2. **The "generic button probe"** — the code's own words: *"a custom button
   with an ordinary label ('Add Contact Info', 'Show Advanced', 'More
   Details') can reveal fields without matching any add/plus pattern. So also
   try EVERY safe, non-destructive clickable button."* It excludes anything
   matching a large `DESTRUCTIVE` regex (`save|submit|delete|cancel|logout|...`)
   — this is EXACTLY the same "click every safe button, but never a
   destructive one" idea you'll see again in the run-time's dialog safety
   (Part 11).

## 6.4 Structural exploration — `extension/src/learn/structural.ts` + `shared/structural-core.ts` + `shared/form-state.ts`

**What is "structural exploration"?** Systematically probing every candidate
interaction (toggle a checkbox, pick each option of a segmented group) to
discover controls that only appear in some states — and PROVING you can undo
each probe before moving to the next.

**Control signatures & structural state** (`shared/form-state.ts` — the real,
literal term "signature" appears here):
```ts
export function controlSig(c: StructuralControl): string {
  return [c.locator, c.widgetClass, c.visible ? 'v' : '-', c.enabled ? 'e' : '-', c.required ? 'r' : '-'].join('§');
}
```
A **structural state** is the SORTED set of every control's signature, hashed
(`canonicalHash`). Rationale, verbatim: *"value changes and re-render noise
produce the SAME hash and an EMPTY delta ... 'port = Mumbai' and 'port =
Chennai' are one state, and a React re-render is not a transition."* This is
the trick that keeps the explorable state space small: we only care whether
the SET OF CONTROLS changed, never what value is currently typed into them.

**The actual algorithm** (`exploreStructural` in `structural.ts`, mirrored
1:1 by `runner/src/structural-explorer.ts` for the CDP path):
1. Snapshot the base state, hash it.
2. `enumerateControlInteractions(classified)` (`shared/structural-core.ts`) —
   build the FULL candidate list up front: toggle-per-checkbox,
   select-option-per-segmented-group-option.
3. Loop over candidates **in enumeration order**, budget-capped (default 30).
   Skip anything submit-shaped.
4. For each: snapshot before → apply → wait → snapshot after → diff
   structural (`diffStates`) and behavioral (`behavioralDiff`) → score
   (`computeImpact`) → **revert** → re-hash and PROVE the revert actually
   restored the base state — if it didn't, that branch is recorded in
   `irreversible` and abandoned rather than continued on a "dirty" form.

> **HONEST AUDIT against the "P2 exploration engine" vocabulary you might
> have heard used loosely around this project:**

| Term | Does it exist in our code? |
|---|---|
| "Structural exploration" | **Yes** — `structural.ts` + `structural-core.ts` + `form-state.ts`, exactly this name |
| "Control signatures" | **Yes**, literal — `controlSig` in `form-state.ts` |
| `UnifiedFormModel` | **Yes**, literal type in `shared/form-model.ts` — but its OWN comment says it currently represents ONE state, with multi-state merging explicitly deferred |
| "Snapshot merging" | The *concept* exists (a `merged` map accumulates newly-revealed controls across probes) but there's no function or type literally named "snapshot merging" |
| **"Frontier search" / "best-first search"** | **Does NOT exist.** `computeImpact` computes a numeric `score` for each probe, but nothing sorts or prioritizes candidates by it — the loop is `for (const it of candidates)`, exhaustive, in enumeration order, budget-capped. There is no priority queue anywhere in this codebase. |
| "30 → 39 controls" style before/after counts | Not a named metric, but exactly this kind of number IS what `ExplorationMetrics`/the coverage report prints in practice |

> **LEGACY / ACCIDENTAL DESIGN callout:** `shared/exploration-policy.ts`
> defines a whole "effect-partition stability" mechanism (`newPartition`,
> `observeEffect`, `isStable`) intended to let a LARGE enumerable list (e.g. a
> 200-country dropdown) stop probing early once its effect on the rest of the
> form stabilizes. It's fully implemented and exported — but nothing in
> `orchestrator.ts`/`structural.ts`/`structural-core.ts` calls it; those files
> only ever check `decision.policy.kind === 'explore-all'`. It's scaffolding
> that isn't wired into the live drive loop yet. If asked "does the system
> bail out early on huge dropdowns," the honest answer is "there's a
> designed mechanism for that, but it isn't connected yet" — not "yes."

## 6.5 Rule inference — `shared/rule-inference.ts` (G4)

Turns the exploration TRACE (the `edges` — "toggling X caused Y to appear")
into a reusable `RuleModel`: `IF predicate THEN effect` rules, each with a
Laplace-smoothed confidence:
```ts
export function confidenceOf(support: number, contradictions: number): number {
  return (support + 1) / (support + contradictions + 2);
}
```
Rules below `CONFIDENCE_FLOOR = 0.7` are flagged `isTentative`. This is
genuinely a small inference engine — "if we saw this reveal happen N times and
never saw it fail to happen, we're fairly (but not 100%) confident it's a
real rule of this form," expressed as one clean formula instead of ad-hoc
heuristics.

## 6.6 Binding — self-schema vs LLM (`shared/self-schema.ts` vs `map-model`/`map-fields`)

**Self-schema (the DEFAULT, CSV-free mode)** — `shared/self-schema.ts`:
```ts
// The fragile step in learning is CSV↔form column matching (the LLM guessing which
// record column a control holds). Self-schema removes that guess entirely: it
// derives one record field per supported control from the form's OWN fused
// accessible name, so binding is identity — a control can only ever bind to its
// own field.
```
Every supported control becomes its OWN record field (slugified from its
accessible name) — there is no guess to get wrong, because the "binding" is
just "this control's field is named after itself." This is why the project
can learn a form with **zero** CSV/database knowledge.

**LLM binding (`'bind'` mode, only when a CSV/record schema IS supplied)** —
`backend/src/services/map-model.ts` asks the model to match each of YOUR
actual database columns to one control id. This is the one place a genuine
"is this fuzzy match right?" judgment call happens.

## 6.7 Coverage gate — `shared/coverage.ts` (F2)

The mechanical proof that no data was silently dropped:
```ts
for (const col of columns) {
  if (!accounted.has(col)) problems.push(`column "${col}" is neither mapped, pending, nor unmatched — SILENT DROP`);
}
```
Every single input column must end up in exactly one bucket — mapped,
pending, or unmatched — or the coverage report fails loudly. `assembleSteps`
also injects **activation steps** (F4b): if a field is gated behind a reveal
trigger, a `click`/`activateWith` step is inserted BEFORE it, topologically
ordered so triggers always run before what they reveal.

## 6.8 F6 — widget contracts (`shared/widget-contract.ts`)

For any combobox-like control, the orchestrator types a probe value and
observes what floating panel appeared (`capture.ts`'s `probeObserve`), then
`deriveContract` turns that observation into a `WidgetContract` — a stable
`{ optionContainer, optionRow?, commit }` — so the RUN-TIME doesn't have to
guess from a hardcoded list of container selectors (Part 10).

## 6.9 Design-time ↔ run-time: the SAME driving code

`orchestrator.ts`'s `dryFillDraft` and the run-time's `background.ts` drive
value steps through the **exact same** `shared/widget-strategies.ts`
functions (`runComboboxStrategy`/`runFillStrategy`/`runSelectByClickStrategy`)
— this is INTENTIONAL DESIGN: whatever the dry-run proves works IS the code
that ships in production, not a look-alike.

### Interview Questions — Part 6

**Beginner**
1. What's the difference between "capture" and "explore"?
2. Why is self-schema binding the default instead of always using an LLM?

**Intermediate**
3. Explain `controlSig`/`canonicalHash` — why does changing a text field's
   VALUE not count as a new structural state?
4. What is the coverage gate protecting against, concretely?

**Advanced**
5. Someone claims this project does "best-first search" over form states.
   Is that accurate? Defend your answer using the actual code.
6. Why does the exploration loop have to PROVE it reverted a probe (re-hash
   after undoing it) instead of just clicking the toggle again and trusting it?

**Scenario**
7. A form has a 300-option country dropdown. What SHOULD happen (by design
   intent) vs. what WOULD actually happen today, given `exploration-policy.ts`'s
   stability mechanism isn't wired in?

### Exercise
Find `shared/structural-core.ts`'s `computeImpact`. Compute its `score`
formula by hand for: a probe that added 1 new control (not previously known)
and produced 0 behavioral changes. Then find where `score` is actually
consumed (or not) — confirm for yourself whether anything sorts by it.

---

# PART 7 — CDP, From Zero

> **Scope check first, because this trips people up:** CDP appears **only**
> in the `runner/` package (a separate, standalone developer tool) and, at
> design-time-probe-time, conceptually in the idea of "trusted input." **The
> shipped Chrome extension itself never uses CDP.** If you remember one
> thing from this Part, remember that boundary.

## 7.1 What is the Chrome DevTools Protocol?

**Concept.** CDP is the JSON-RPC-style protocol Chrome's DevTools itself uses
to inspect/control a running Chrome instance — network panel, Elements panel,
breakpoints, all of it talk to the browser over CDP. Chrome exposes this
protocol over a WebSocket when started with `--remote-debugging-port=9222`
(or similar). **Anything DevTools can do, CDP can do programmatically** —
including dispatching genuinely trusted mouse/keyboard input.

**Why it exists.** So tools (DevTools, but also Puppeteer, Playwright,
Selenium's CDP backend, and our `runner/`) can automate/inspect a REAL
browser instance without needing a browser-specific plugin API.

**What it can control:** navigation, DOM inspection, network interception,
screenshots, and — the piece we actually use — the `Input` domain:
`Input.dispatchMouseEvent`, `Input.dispatchKeyEvent`. Events dispatched this
way are indistinguishable, from the page's point of view, from a real human's
input — they arrive at the OS/browser input layer, not injected via
JavaScript (contrast with Part 8's synthetic events).

## 7.2 Our actual CDP usage — `runner/src/trusted-input.ts`

```ts
export async function cdpTrustedInput(page: Page): Promise<TrustedInput> {
  const cdp = await page.context().newCDPSession(page);
  return {
    async clickAt(x, y) {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 1, clickCount: 1 });
    },
    async typeText(text) {
      for (const ch of text) {
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', text: ch, key: ch });
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
      }
    },
    async pressKey(key) { /* similar, via 'rawKeyDown'/'keyUp' */ },
  };
}
```
`page.context().newCDPSession(page)` opens a direct CDP channel to that page
(Playwright exposes this as an escape hatch beyond its own high-level API).
Every method is a raw `Input.*` command — genuinely trusted browser input.

**What problem trusted input solves.** Some widgets (server-backed
autocompletes especially) gate their behavior on `event.isTrusted === true`
— either directly, or indirectly because their framework's synthetic-input
detection is that strict. `runner/` uses this in `dry-run.ts`/`ratify.ts`/
`probe-widget.ts` to MEASURE, once per widget at design/learn time, whether
that widget genuinely needs trusted input or will accept synthetic input —
recorded as the step's `inputTier` (Part 8). It is a **design-time
measurement tool**, not a production dependency.

**Why the shipped extension doesn't use it.** A content script has no way to
open a CDP session on itself — that capability requires the `debugger`
permission (`chrome.debugger`), which we deliberately removed (Part 2.2) once
we proved every widget in this project's real-world testing accepts
synthetic input (Part 8) well enough for production. CDP stays a **design-
time-only** tool that runs against a separately-launched, debuggable Chrome
instance — never the operator's own logged-in browser.

## 7.3 `runner/src/*` — the whole CDP toolbox, mapped

| File | Role |
|---|---|
| `trusted-input.ts` | `cdpTrustedInput` (above) + `monitorDomBridge` — `page.evaluate` calls into `window.__voltusMonitor` (the SAME runtime code the extension ships — see Part 4.4's "what ships is what's tested") |
| `dry-run.ts` | CLI: connects over CDP, injects the real `extension/dist/monitor.js`, probes+fills a draft recipe, reports what persisted — never submits |
| `ratify.ts` | CLI: the human-approval flow — fills, verifies, interactively reviews bindings, requires explicit confirmation before ever computing a submit point, versions and commits the recipe |
| `extract.ts` | Node-side, Playwright-`page.evaluate`-based control capture — a hand-maintained twin of `extension/src/learn/capture.ts` (NOT auto-shared; see Part 6's honesty note reused here — two packages, two copies, by necessity since one runs in-page and one is injected by Playwright) |
| `structural-explorer.ts` | The CDP-driven twin of `extension/src/learn/structural.ts`, re-exporting the SAME pure core from `shared/structural-core.ts` |
| `mock-check.ts` | An automated safety-proof suite against a local mock portal + injected faults (moved submit button, renamed field, server error) — proves halt-not-heal behavior mechanically |

## 7.4 Interview Questions — Part 7

**Beginner**
1. What does `--remote-debugging-port` enable, and what protocol does it expose?
2. What's the one CDP domain our code actually uses?

**Intermediate**
3. Why does `runner/` need CDP at all if the extension doesn't?
4. What's the difference between `page.evaluate` and a raw CDP `Input.*` call, in terms of trust?

**Advanced**
5. If Chrome ever removed `chrome.debugger` entirely, what would break in
   THIS project? (Trick question — think carefully about which package
   actually depends on it.)
6. Why is `monitorDomBridge`'s existence proof that "the tested path is the
   shipped path" isn't just a slogan?

---

# PART 8 (Playwright) — From Zero, Scoped to Our Use

## 8.1 What is Playwright, and what's OUR relationship to it?

**Concept.** Playwright is a browser-automation library (Microsoft) offering
a high-level API — `browser`, `context`, `page`, `locator`, `page.evaluate`,
`page.keyboard`, `page.mouse` — built on top of CDP (for Chromium) under the
hood. `runner/` depends on `playwright-core` (the lean version — no bundled
browsers; it connects to an already-running Chrome via
`chromium.connectOverCDP(...)`).

**Why we don't just use Playwright for everything.** Playwright automates a
browser Playwright itself launched (or connects to a debuggable one) — it has
no concept of "the operator's own already-logged-in Chrome, with the
extension already installed, running as a normal user session." Our
production requirement is exactly that: no separate browser, no re-login,
operator stays in control. So Playwright's role is confined to the
`runner/`'s **design-time developer tooling**, connecting to a Chrome you
deliberately started with debugging enabled for THAT purpose.

## 8.2 The pieces we actually use, each with our code

| Playwright concept | What it is | Where we use it |
|---|---|---|
| `chromium.connectOverCDP(url)` | Attach to an already-running Chrome via CDP, instead of launching a new one | Every `runner/` CLI script's `main()` — `dry-run.ts`, `ratify.ts`, `explore2.ts`, etc. |
| `browser.contexts()[0]` / `context.pages()` | A `context` = one browser profile's set of tabs; `pages()` lists open tabs | `pickFormTab(context.pages())` — find the real portal tab among whatever's open |
| `page.evaluate(fn, arg)` | Run a function INSIDE the page's JS world and get the (serializable) return value back in Node | `structural-explorer.ts` (snapshots), `dry-run.ts`/`ratify.ts` (calling `window.__voltusMonitor.*`), `extract.ts` (control capture) |
| `page.context().newCDPSession(page)` | Escape-hatch to raw CDP (Part 7) | `trusted-input.ts` |
| `page.keyboard.type(text)` | Playwright's own trusted-ish typing helper | `probe-widget.ts` — "server-backed dropdowns need genuine input events" |
| `page.locator(...)`/`ariaSnapshot()` | Playwright's own locator/accessibility-tree APIs | `learn.ts` (v1 pipeline) calls `page.locator('body').ariaSnapshot()` to get an aria-tree text dump, which `normalize.ts` then parses |
| Actionability checks | Playwright's `locator.click()` auto-waits for attached/visible/stable/enabled/receives-events before clicking | We don't call Playwright's OWN actionability-gated click for our production replay — instead we **reimplemented the same checks by hand** in `extension/src/runtime/dom/actionability.ts`'s `submitPoint`, so the CONTENT SCRIPT (which has no Playwright available to it) gets equivalent safety. Comment in the source literally says: *"computed with Playwright's exact 'actionability' checks."* |

> **INTERVIEW CRITICAL:** that last row is a great "why" story. We didn't
> avoid Playwright's actionability checks because we thought they were wrong
> — we ported the SAME checks (attached → visible → stable across two
> animation frames → enabled → receives-events) into plain DOM code, because
> the place that needs them (the content script, driving the operator's real
> tab) structurally cannot depend on a Node-only library like Playwright.

## 8.3 Interview Questions — Part 8

**Beginner**
1. What does `page.evaluate` actually do — where does the function run?
2. Why does `runner/` use `connectOverCDP` instead of `chromium.launch()`?

**Intermediate**
3. `structural-explorer.ts` and `extension/src/learn/structural.ts` implement
   "the same algorithm." What do they share, and what do they each have to
   reimplement separately, and why?

**Advanced**
4. Explain, in your own words, why `dom/actionability.ts`'s `submitPoint`
   exists as hand-written DOM code instead of "just calling
   `locator.click()`." What would have to be true for the latter to work?

### Exercise
Open `runner/src/dry-run.ts` and find the exact line that injects
`extension/dist/monitor.js` into the live page. Then open
`extension/src/runtime/monitor.global.ts` and explain what object that
injected file creates on `window`, and why that object's key set had to stay
byte-for-byte identical during the Part-11-adjacent runtime refactor (see
this repo's `extension/src/runtime/ARCHITECTURE.md`).

---

# PART 9 — Trusted Input vs. Synthetic Input (the most-asked-about chapter)

If an interviewer only lets you talk about ONE technical deep-dive, make it
this one. It's where "I know React" meets "I've actually automated a browser
from the outside," and it's the part of this codebase with the most
deliberate, battle-tested engineering in it.

## 9.1 The five ways to "put a value into a field" — ranked by trust

```
element.value = x                          (1 — plain DOM assignment)
        ↓
native prototype setter + dispatchEvent    (2 — our "dom"/"native" tier)
        ↓
element.dispatchEvent(new Event(...))       (part of #2, not separate)
        ↓
Playwright's page.keyboard / locator.fill   (3 — design-time only, in runner/)
        ↓
CDP Input.dispatchKeyEvent/MouseEvent        (4 — "cdp" tier, genuinely trusted)
```

### (1) `element.value = x` — why it silently fails on React

**Concept.** This looks like it should just work — and it visually does, for
one instant. The problem: React (and Vue, Angular) don't read the DOM to know
what an input holds; they keep their OWN internal record of it, and they
control what gets painted on the NEXT render. If you mutate `.value` directly,
you changed the DOM node but not React's internal record — the very next
re-render (which for a controlled input can be nearly immediate) **overwrites
your change back to whatever React thinks it should be.**

Our own comment on this, `extension/src/runtime/dom/native-value.ts`:
```ts
// React-controlled inputs can overwrite a direct `.value` assignment
// during the next render, so use the native prototype setter and then
// dispatch the events the framework observes.
```

### (2) The native prototype setter — WHY this specific trick works

**The mechanism, precisely.** Browsers implement `<input>.value` as an
**accessor property** (a getter+setter pair) defined on `HTMLInputElement.prototype`
— NOT a plain data property on each element instance. React, to build its
"controlled input" behavior, installs its OWN tracking on top of that (via an
internal `inputValueTracking` module that wraps the property). The trick:
grab the ORIGINAL prototype's setter function BEFORE anything wraps it, and
call it directly — bypassing whatever tracking sits on the instance.

```ts
export function setNativeValue(element: Element, value: string): void {
  const proto =
    element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
    : element instanceof HTMLSelectElement ? HTMLSelectElement.prototype
    : element instanceof HTMLInputElement ? HTMLInputElement.prototype
    : null;
  const setter = proto ? Object.getOwnPropertyDescriptor(proto, 'value')?.set : undefined;
  if (setter) setter.call(element, value);
  else (element as HTMLInputElement).value = value;
}
```
`Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set` —
this reaches past ANY instance-level wrapping and gets the browser's real
setter function object, then `.call(element, value)` invokes it directly on
our element. The underlying value changes at the true DOM level; React's own
tracker (which usually intercepts assignment via the property, not via direct
function calls) is bypassed — so on the NEXT input event, when React reads
the current value to compare against what it last recorded, it finds a
genuine mismatch and treats it as a real change, instead of "nothing to do."

### `announce()` — telling the page a human interacted

Setting the value (by any method) fires **zero** events by itself. A
React-controlled input listens for the DOM `input`/`change` events (that's
what `onChange` compiles down to) — no event, no `onChange` call, no state
update, no re-render with your new value reflected anywhere else in the app.
```ts
export function announce(element: Element): void {
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}
```
**Every value-write in this codebase is TWO steps: `setNativeValue` THEN
`announce`.** Miss either one and it looks fine for a split second and then
silently reverts, or never gets picked up by the app at all. This exact bug
(field visibly filled, then reverts) is Part 15's #7 debugging playbook.

### (3)/(4) `isTrusted`, and why some widgets need MORE than the trick above

**Concept.** Every DOM event has a read-only `.isTrusted` boolean. It's `true`
ONLY for events the browser itself generated from real hardware input.
`dispatchEvent(new MouseEvent(...))` — no matter how perfectly you shape it —
always produces `isTrusted: false`. This is a hard browser guarantee, not a
gap you can engineer around from JavaScript.

**Why that matters:** some widgets (server-backed autocompletes especially)
gate real behavior on `isTrusted`, either directly or because their
framework's internal input-handling is stricter about what it treats as a
"real" keystroke sequence. For those, our synthetic events (however faithful)
won't trigger the search/dropdown logic at all.

**Our answer: MEASURE per widget, don't assume.** `shared/widget-strategies.ts`'s
top comment: *"It is transport-agnostic: `TrustedInput` and `DomBridge` are
injected... Both bottom out in the same CDP `Input.*` commands, so dry-run
runs the EXACT sequence production ships."* And `recipe.ts`'s `Step.inputTier`
comment: *"decided at LEARN time and executed unchanged in production — never
runtime escalation... a step never escalates itself at run time, because then
production would silently differ from the dry-run that approved it."*

> **SAFETY INVARIANT + INTERVIEW CRITICAL:** the tier (`'dom' | 'native' |
> 'cdp'`) is decided ONCE, at design time, per widget, and BAKED INTO THE
> RECIPE. The run-time never says "that didn't work, let me try something
> more aggressive" — it uses whatever tier the recipe declares, every time,
> identically. This is what makes production behavior provable from the
> dry-run that approved it.

**But wait — does the shipped extension ever actually use the `'cdp'` tier?**
No. `background.ts`'s own comment: *"the operator is a pure content script —
it drives the form entirely with SYNTHETIC input... `inputFor` returns the
synthetic transport for every step and throws only if a recipe were to
declare inputTier 'cdp', which this operator no longer supports."* In
practice, every widget this project has actually shipped against accepts
synthetic input well enough — `'cdp'` exists in the type/schema (and is
genuinely used by `runner/`'s design-time tooling, where CDP IS available) but
the PRODUCTION extension path would throw if a recipe ever asked for it. This
is a real, notable fact — flag it if asked.

## 9.2 The synthetic event sequence, and why it's a SEQUENCE

**Concept, again, with the "why."** A widget library listens for whichever
events its own implementation happens to use — Radix listens to Pointer
Events; some older/simpler widgets to Mouse Events; some to both. Firing only
`click` misses anything gated on `pointerdown`/`mousedown` (e.g., "close this
dropdown on outside pointerdown" logic, or drag-style interactions).

```ts
export function synthClickElement(el: Element): void {
  (el as HTMLElement).scrollIntoView({ block: 'nearest', inline: 'nearest' });
  for (const type of ['pointerover', 'pointerenter', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
  }
  (el as HTMLElement).click();
}
```
And the coordinate-based version, `syntheticClickAt` (`input/synthetic-click.ts`),
fires BOTH `PointerEvent` and its legacy `MouseEvent` twin at each stage
because *"libraries are split over which they listen for."* It also moves
focus explicitly after `pointerdown` — *"a real mousedown moves focus — to the
control, not to an inner `<span>`"* — using `hit.closest(FOCUSABLE)` so focus
lands on the actual interactive ancestor, not whatever decorative element the
coordinate happened to hit.

### Typing — `syntheticType`, character by character, on purpose

```ts
for (const ch of text) {
  const proceed = el.dispatchEvent(new KeyboardEvent('keydown', init));
  if (proceed && editable) {
    const notCancelled = input.dispatchEvent(new InputEvent('beforeinput', {...}));
    if (notCancelled) {
      setNativeValue(input, (input.value ?? '') + ch);
      input.dispatchEvent(new InputEvent('input', {...}));
    }
  }
  el.dispatchEvent(new KeyboardEvent('keyup', init));
}
```
Order matches a real browser: `keydown → beforeinput → (native value write) →
input → keyup`. **If a widget's `keydown` listener calls
`preventDefault()`, our code suppresses the character too** — exactly what a
real keystroke would do. This fidelity is why the code fires ONE character at
a time instead of setting the whole string once: an autocomplete that
searches-as-you-type needs to observe each intermediate value, not just the
final one.

**The one deliberate exception** — constrained inputs:
```ts
const CONSTRAINED_INPUT = new Set(['number', 'date', 'datetime-local', 'month', 'week', 'time', 'range', 'color']);
```
A partial value like `"2023-"` for a date input is invalid — the browser
rejects each intermediate keystroke ("cannot be parsed"), so typing
character-by-character NEVER completes a valid date at all. For these, the
FULL value is set in one shot instead, exactly like a native fill. > **LEGACY
CONTEXT:** the project's own dated log records this as a real, previously-shipped
bug ("cannot be parsed" spam) that got fixed by adding this special case.

## 9.3 `shared/widget-strategies.ts` — where the DECISION of "how to drive this" lives

This is the transport-agnostic layer ABOVE the raw input primitives — it
decides the SEQUENCE of actions (open → type → wait → click option → verify),
while `TrustedInput`/`DomBridge` (injected) decide the TRANSPORT.

```ts
export function inputFor(step: Step, trusted: TrustedInput | null, dom: DomBridge): TrustedInput {
  if (step.inputTier !== 'cdp') return domSyntheticInput(dom);
  if (!trusted) throw new Error(`step "${step.id}" declares inputTier "cdp" but no trusted-input transport is available`);
  return trusted;
}
```
`runFillStrategy` (plain text fields), `runComboboxStrategy` (server-backed
autocompletes — open, wait for options, type to search if none appeared,
click the matching option, read back and verify, retry once), and
`runSelectByClickStrategy` (segmented button-groups — Part 10) are the THREE
strategies. Both `runner/`'s dry-run/ratify tools AND the extension's
`background.ts` call these SAME functions — this is the "what's tested is
what ships" guarantee from Part 4.4, made concrete.

### Interview Questions — Part 9

**Beginner**
1. Why doesn't `input.value = 'x'` reliably work on a React-controlled input?
2. What does `.isTrusted` mean, and can JavaScript ever set it to `true` itself?

**Intermediate**
3. Walk through exactly what `setNativeValue` + `announce` do, in order, and
   why both steps are necessary.
4. Why does `syntheticType` type one character at a time instead of setting
   the whole string and firing one `input` event?

**Advanced**
5. `inputTier` is decided at learn time and never escalated at run time.
   What safety property does that buy you, and what's the cost (name a
   scenario where it could bite you)?
6. The production extension throws if a step declares `inputTier: 'cdp'`.
   Is that a bug or a deliberate constraint? Defend your answer.

**Scenario**
7. A widget accepts synthetic clicks but its internal search never fires
   unless the keystrokes are trusted. Where in this codebase would that fact
   get recorded, and by which tool would it have been discovered?

**Follow-up (the "why not just escalate automatically" trap)**
8. Why not have the run-time detect "synthetic input didn't work" and
   automatically retry with a more aggressive method? (Answer: that would
   make production behavior depend on a live, undocumented decision instead
   of the exact thing the dry-run proved — re-read the SAFETY INVARIANT
   above if you're unsure.)

### Exercise
Find the exact line in `filling/apply-step.ts` where a `'select'` action on a
custom button/div dropdown returns `false` instead of trying to set a value.
Explain, using this Part's vocabulary, why that's the CORRECT behavior rather
than a missing feature.

---

# PART 10 — Locators, Deeply

## 10.1 What is a locator, and why does it matter this much?

**Concept.** A locator is a STRING description of how to find one element,
resolved fresh against the live DOM every time (never a cached element
reference — the page can re-render at any moment). The gap between "finding
AN element" and "finding the CORRECT element" is where almost every real bug
in this system has come from.

**Why a bad locator is dangerous, not just wrong.** A locator that resolves
to nothing fails safely (a clean "not found," see Part 11). A locator that
resolves to the WRONG element fails **silently** — it looks like success. Two
real, documented incidents from this project prove the point:
- POL and POD (origin/destination port fields) both matched the SAME
  placeholder text ("Country, Port, Airport") — one locator, two intended
  fields → `shared/recipe.ts`'s duplicate-locator check exists BECAUSE of this
  (Part 5.5).
- A background list row reading "Corporate Offices" got clicked instead of a
  real dropdown option, loading the wrong record — because a search wasn't
  scoped tightly enough (Part 10.4 covers the fix).

## 10.2 Our locator strategies

```ts
if (strategy === 'getByLabel') return findByLabel(value);
if (strategy === 'getByLabelNth') return findByLabelNth(value);
if (strategy === 'getByRole') return findByRole(value);
// else: bare CSS selector
return document.querySelector(locator);
```
(`extension/src/runtime/locator/resolve.ts`)

**`getByLabel:<text>`** — resolve by VISIBLE label text. This portal (and most
real ones) has NO proper `for=`/aria association, so resolution falls back to
**proximity**: exact label text match → the label's nested/`for`-linked
control → the nearest control within a small enclosing container (capped at 4
ancestor hops). A second pass handles labels that are the TAIL of a noisy
wanted string (an aria snapshot sometimes merges a neighbor's trailing words
onto a field's label — "Delivery Shipment Type" where the real label is just
"Shipment Type").

**`getByLabelNth:<text>|<k>`** — for REPEATED fields sharing one on-page label
(four "Accounting" rows, or the same field name reused in an AR and an AP
section) — picks the k-th match in document order, so each clone is uniquely
addressable despite the shared label text.

**`getByRole:<role>[name="..."]`** — ARIA role + optional accessible name,
mapped to the NATIVE elements that carry that role implicitly (`heading` →
real `<h1>`-`<h6>`, not only `[role="heading"]`).

**Bare CSS** — anything else (`#id`, `.class`, `[attr=...]`) is passed
straight to `document.querySelector`.

## 10.3 The fallback chain

```ts
export function resolveChain(locator: { primary: string; fallbacks?: string[] }): Resolved | null {
  const primary = resolveOne(locator.primary);
  if (primary) return { element: primary, usedFallback: false };
  for (const fallback of locator.fallbacks ?? []) {
    const candidate = resolveOne(fallback);
    if (candidate) return { element: candidate, usedFallback: true };
  }
  return null;
}
```
Tried in order: **accessibility-first, then structural CSS as backup** — this
absorbs most drift (a portal redesign that changes markup but keeps the same
label) with zero AI call. `usedFallback: true` is a real signal recorded on
every `StepResult` — "this still worked, but the portal moved" — the exact
data a future healer (Part 4.4) would consume.

**How the chain is BUILT at learn time** — `shared/locator-ladder.ts`'s
`buildLocatorChain`:
```ts
if (label) {
  push(label);       // accessibility-first primary
  push(container);   // then structural CSS as FALLBACKS
  push(ph); push(byId); push(byName); push(byData);
} else {
  push(container);    // no label at all → the row-scoped container is the STRONGEST unique anchor
  push(ph); push(byId); push(byName); push(byData);
  if (sig.name) push(`getByLabel:${sig.name}`);   // still worth a last-resort attempt
}
```
And `isDegenerateLocator` flags a locator that identifies NOTHING specific
(a bare `getByRole:input` with no name) — the project's own comment explains
WHY this rule exists: their real Playwright suite showed there is **no**
`input` role at all (text→`textbox`, number→`spinbutton`, select→`combobox`)
— an earlier version of this ladder emitted the invalid, non-unique
`getByRole:input` and it collapsed six distinct fields onto one locator.

## 10.4 Modal scoping — `activeRoot()`, and the incident it prevents

```ts
export function activeRoot(): Document | Element {
  const dialogs = Array.from(document.querySelectorAll('[role="dialog"]'))
    .filter((d) => (d as HTMLElement).getClientRects().length > 0);
  return dialogs[dialogs.length - 1] ?? document;
}
```
> **SAFETY INVARIANT.** When a modal is open, EVERY locator resolution scopes
> to it. A booking form is a modal floating over a background list page — if
> you search the whole document, you can resolve (and fill/click) the
> BACKGROUND page's own fields. This is exactly the "Corporate Offices"
> incident from 10.1: a dropdown search that wasn't scoped this way matched a
> visible cell in the list behind the modal.

`getClientRects()`, not `offsetParent` — the code's own reason: modal dialogs
are typically `position: fixed`, for which `offsetParent` is `null` even when
the dialog is fully on screen and interactive. Using the wrong visibility
check here would make `activeRoot()` think NO dialog is open at all.

### Interview Questions — Part 10 (locators)

**Beginner**
1. What are the three special locator prefixes, and what does a bare string fall back to?
2. Why does `getByLabelNth` exist — what real-world field layout needs it?

**Intermediate**
3. Explain the fallback chain's ordering rationale — why accessibility-first,
   structural-CSS-second, instead of the reverse?
4. Why does `activeRoot()` check `getClientRects()` instead of `offsetParent`?

**Advanced**
5. Describe, precisely, how a duplicate-locator bug (POL/POD) would manifest
   at run time if the schema-level duplicate check (Part 5.5) didn't exist.
6. `isDegenerateLocator` flags `getByRole:input` as invalid. Why specifically
   is that role name a red flag rather than just an unusual one?

### Exercise
Find `findByLabel`'s "Pass 2" (the noisy-tail-matching logic) in
`extension/src/runtime/locator/by-label.ts`. Construct a concrete example
label pair (a "noisy" aria-merged string and the real on-page label) where
Pass 1 would miss and Pass 2 would catch it.

---

# PART 11 — Dropdown / Combobox / Segmented-Group Automation

## 11.1 The taxonomy

| Widget | What it looks like | How we drive it |
|---|---|---|
| Native `<select>` | Real `<option>` elements, real `.value` | `applyStep`'s `select` branch — direct value-set, matched by option text OR value |
| Text-input combobox | An `<input>` whose typed text IS the value, no options list | Same `select` branch, sets `.value` directly if it's an `HTMLInputElement` |
| Server-backed / async-search combobox | Type → server returns options in a floating panel → click one | `combobox` action + `runComboboxStrategy` (Part 9.3) |
| Segmented button-group / tile selector | A row of buttons/tiles, no listbox at all, click the matching one | `select-by-click` action + `runSelectByClickStrategy` + `widgets/segmented/` |
| Custom button/div dropdown with no learned contract | Unknown markup | Structural fallback detection (11.3) |

## 11.2 Why searching the WHOLE document for an option is dangerous

Same root cause as 10.4, applied to dropdown OPTIONS specifically. An open
autocomplete's option panel is often **portaled** — rendered outside the
dialog's DOM subtree entirely (common in Radix/Popper-style libraries) — so
you genuinely can't just scope to `activeRoot()`. But searching the ENTIRE
page for "an option-like row" risks matching something in the background
page (a table cell, a list item) that happens to have similar markup. This
is literally the "Automobiles instead of Corporate Offices" bug from the
project's own history.

**The fix, in `widgets/dropdown/option-panels.ts`:**
```ts
export const OPTION_CONTAINERS =
  '[role="listbox"], [cmdk-list], [data-radix-popper-content-wrapper], [data-radix-select-viewport], [class*="popover"], ' +
  '[class*="absolute"][class*="bg-background"][class*="border-2"]';
```
Plus a SIZE guard applied everywhere this selector is used:
```ts
return !(r.width > vw * 0.9 && r.height > vh * 0.9); // never the whole-page shell
```
A dropdown is a SMALL overlay. Anything covering ~90%+ of the viewport is
treated as "the page itself," never a candidate option container — even if
it happens to also match the class heuristics (the app's own full-page
layout containers can be `absolute bg-background` too).

## 11.3 The structural fallback — finding an unknown widget BY SHAPE

```ts
function floatingOptionPanels(): Element[] {
  // position absolute/fixed, not the full-page shell, holds clickable option-like rows
  ...
}
```
When neither a learned contract NOR the class heuristics match a widget's
markup, this function recognizes a suggestion panel by its GEOMETRY instead:
a small, floating (`position: absolute`/`fixed`), non-full-page overlay that
contains at least one clickable, short-text row. This is what lets the
system drive a dropdown whose exact class names it has never seen before —
literally the "a suggestion is coming but it's not getting selected" problem,
solved generically instead of by adding one more hardcoded selector per portal.

## 11.4 Never auto-picking a "+ Create/Add New" row

```ts
function isCreatableRow(t: string): boolean {
  if (/^[+＋]/.test(s)) return true;
  return /\b(create|add)\b.*\b(new|item|option|master|record|entry|another)\b/.test(s) || /^(create|add)\b/.test(s);
}
```
> **SAFETY INVARIANT.** A creatable-entity row (common in searchable
> selects — "+ Add New Organization") is NEVER auto-picked unless the wanted
> value literally IS that row's text. Picking one opens a SECOND form/dialog
> and derails the entire fill (this is why `safety/dialog-guard.ts`'s
> stray-dialog recovery exists at all — Part 12 covers the recovery side).

## 11.5 F6 — learned widget contracts (`shared/widget-contract.ts`)

Instead of the run-time guessing from the hardcoded heuristics above FOREVER,
the learner PROBES each combobox once (types a value, observes what
appeared) and derives a `WidgetContract`:
```ts
export interface WidgetContract {
  optionContainer: string;
  optionRow?: string;
  commit: 'click-option' | 'enter-key' | 'double-click' | 'modal-row-select';
}
```
At run time, `findVisibleOption`/`clickOption` etc. try the LEARNED contract
selector FIRST, falling back to the global heuristics only if the contract's
selector doesn't resolve (the page changed) — *"When present it is used
FIRST; the global heuristics are the fallback."* This is a clean example of
"deterministic-where-possible, general-heuristic-as-safety-net."

## 11.6 Segmented button-groups (`widgets/segmented/`)

No listbox, no `<option>`s — Incoterms/Mode-of-Shipment-style UIs where you
click the tile whose text matches. The hard part isn't clicking — it's
**scoping to the right GROUP**:
```ts
export function scGroupScope(labelEl: Element): Element {
  // the nearest following sibling (walking up a few levels) holding >=2 option candidates
}
```
Without this, one group's selection logic could read or click a DIFFERENT
group's tile (e.g., "Import" in the Direction group vs. "Import Clearance"
somewhere else on the page). Matching itself is a **token-prefix** rule, not
plain substring:
```ts
// "FCA" (the tile's own short label) is a token-prefix of "FCA - Free Carrier" (the full data value)
// This also correctly REJECTS "Sea" matching "SEALEAD" — a real near-miss this rule was built to avoid.
```

### Interview Questions — Part 11

**Beginner**
1. Name the 5 widget categories in our taxonomy and one action/strategy for each.
2. Why is a size guard (`< 90% of viewport`) part of the option-container detection?

**Intermediate**
3. Explain the structural fallback (`floatingOptionPanels`) — what does it
   check INSTEAD of class names, and why does that generalize better?
4. Why does `scGroupScope` matter — what's the concrete failure if two
   button-groups aren't scoped apart?

**Advanced**
5. Walk through F6 end to end: how is a `WidgetContract` learned, stored, and
   consumed, and what happens if the page changes enough that the learned
   selector stops resolving?
6. `isCreatableRow` has a bypass when the WANTED VALUE itself looks
   creatable. Why is that the correct behavior rather than a loophole?

**Scenario**
7. A new portal's dropdown renders its options as a `<ul>` of `<li>` with no
   ARIA roles and no recognizable class names. Trace exactly which mechanism
   in this codebase would still be able to find and click the right option.

### Exercise
Open `extension/src/runtime/widgets/dropdown/find-option.ts` and
`commit-option.ts`. Find the exact difference between how `clickOption`
commits a choice versus how `pickFirstOption` does, and explain in your own
words why `pickFirstOption` is design-time-only.

---

# PART 12 — Safety Architecture

## 12.1 Why automation can be dangerous, stated plainly

Every action this system takes is a real interaction with a real, often
business-critical web application — a mis-click can create a duplicate
booking, corrupt a form's state, or (worst case) submit incomplete/wrong
data as if a human confirmed it. Unlike a bug in a normal web app (which a
user can just refresh past), a *submitted* booking may already be
irreversible in the real world (a shipment gets scheduled). The entire
safety architecture exists to make the ONE irreversible action (submit)
maximally hard to trigger by mistake, while keeping everything else cheap to
retry.

## 12.2 Why submit is fundamentally different from filling

| | Filling | Submitting |
|---|---|---|
| Idempotent? | Mostly yes (`step.idempotent`, usually `true`) | **Never** — `idempotent: z.literal(false)`, enforced by the type system (Part 5.4) |
| Repeatable if it fails? | Yes — a miss is just recorded and retried on the next attempt | **No** — one attempt, ever, per run |
| Can auto-heal? | In principle, yes (future healing plane) | **Never** — `neverAutoHeal` must include `'submit'` or the schema itself refuses to parse (Part 4.4) |
| What happens on a locator miss? | Halt if `required`, else skip | Halt, unconditionally — *"never healed, never guessed at"* |

This is why `submitRecipe` is its own top-level function, never called from
inside `fillForm`, and why `background.ts`'s orchestration only reaches the
submit step **after** every field (including CDP/trusted-driven widgets) has
been filled AND verified:
```ts
if (!dryRun && !result.ok) {
  console.warn('[background] NOT submitting — some fields did not verify (see FAILED above).');
}
```

## 12.3 Dry-run must NEVER submit — how that's actually enforced

Not by convention — structurally. `fillForm`'s own signature takes `opts:
{ dryRun: boolean }`, and the dry-run flag changes ONLY the halt-vs-record
behavior on a miss (Part 5's "keeps going so the developer sees every
field's result in one pass"). **`fillForm` never calls `submitRecipe` under
ANY value of `dryRun`** — the only caller of `submitRecipe` in the whole
codebase is `background.ts`'s `startRun`, gated behind `if (!dryRun &&
result.ok)`. There is no code path from "start a dry-run" to "click submit" —
not a flag check that could be wrong, an entirely separate function that
dry-run's caller simply never invokes.

## 12.4 Fallback locators: fine for fields, sensitive for submit

Both fields and submit use the SAME `resolveChain` mechanism (Part 10.3) —
but the STAKES differ. A field resolving on a fallback just means "the
portal moved a little, still found it, flagged as drift." **A wrong
resolution on submit means clicking the WRONG button** — this is why
`probeRecipe` explicitly includes the submit locator in its read-only report
(Part 5's classic bug: "submit points at the logo"). The mechanism doesn't
change; the review discipline around it does — `ratify.ts`'s mandatory,
un-skippable human confirmation before a submit locator is ever trusted
(Part 6.9/18).

## 12.5 Actionability — visible, stable, enabled, receives-events

`extension/src/runtime/dom/actionability.ts`'s `submitPoint`, ported by hand
from Playwright's own click-actionability algorithm (Part 8.2):

```
attached  →  the locator resolves to SOMETHING
   ↓
enabled   →  not disabled / aria-disabled (checked BEFORE the frame wait — cheap early-out)
   ↓
STABLE    →  bounding box identical across TWO consecutive animation frames
   ↓            (not still animating/transitioning in)
visible   →  non-zero width/height
   ↓
enabled (again)  →  state may have changed across the two frames
   ↓
receives events  →  elementFromPoint(centre) actually hits this element or a child
   ↓
READY — safe to click
```
Each unready state returns a REASON (`'disabled' | 'animating' | 'not
visible' | 'covered'`), polled by `background.ts` for up to 30 seconds
(Playwright's own default action timeout) before giving up and halting.

## 12.6 Hit-testing — the guard that makes a coordinate click safe

```ts
const hit = document.elementFromPoint(x, y);
if (hit && (hit === el || el.contains(hit) || hit.contains(el))) return { x, y };
return null;
```
A rect can be STALE (page scrolled, something rendered on top between
measuring and clicking). This re-confirms, at the moment of truth, that
clicking at `(x,y)` right now would land on the intended element or a
descendant/ancestor of it — never a nearby button that happens to occupy the
same pixels.

## 12.7 Dialog guards — never touch the wrong dialog

`safety/dialog-guard.ts`'s `closeStrayDialog`:
```ts
const stray = dialogs.filter((d) => !(formEl && (d.contains(formEl) || d === formEl)));
if (stray.length === 0) return false; // only the form is open → never close it
```
> **SAFETY INVARIANT.** `protectSelector` (the form's own `readySelector`)
> identifies the dialog we must NEVER close. Only a dialog that does not
> contain that element is ever a candidate to close. `dismissOverlays` never
> presses Escape (which would close the modal form itself) — it only clicks a
> neutral point strictly INSIDE the active dialog's own bounds.

## 12.8 Idempotency, concretely

```ts
// Native checkbox — idempotent: SET the property, never TOGGLE it
element.checked = wanted;
// ARIA checkbox — click ONLY if not already in the wanted state
if (current !== wanted) (element as HTMLElement).click();
```
A checkbox implemented as a clickable div/button has no `.checked` setter —
the ONLY way to change it is a click, which TOGGLES. If you clicked
unconditionally, re-running the same recipe on the same state would flip it
back — a re-run must be a no-op if nothing needs to change, which is exactly
what the `if (current !== wanted)` guard buys you.

## 12.9 Halt behavior — the safe default, everywhere

Every "can't do this safely" path in the runtime returns a `halted` result
with a human-readable reason, never a silent no-op and never a best-effort
guess:
```ts
export function halted(steps: StepResult[], reason: string): FillResult {
  return { ok: false, phase: 'halted', steps, reason };
}
```
Used identically by `fillForm` (locator/value misses on a required, live
step) and `submitRecipe` (submit locator missing). One function, one shape,
one philosophy: when in doubt, stop and say why — never proceed on a guess.

### Interview Questions — Part 12

**Beginner**
1. What makes submit different from every other action in the system?
2. What are the four actionability checks, in order?

**Intermediate**
3. Explain, precisely, why "dry-run never submits" is a structural fact and
   not just a flag check.
4. Why does a checkbox implemented as a clickable div need a conditional
   click instead of an unconditional one?

**Advanced**
5. Given the hit-test guard exists, could a submit click EVER land on the
   wrong element due to a stale rect? Walk through why or why not.
6. Design a NEW safety invariant this system doesn't have yet, and justify
   it using the same reasoning style as the existing ones.

**Scenario**
7. A portal briefly shows a loading spinner directly over the Save button
   during a re-render. What does `submitPoint` report during that window,
   and what does the caller do with that report?

### Exercise
Find every function in `extension/src/runtime/` whose return type includes
`null` specifically to represent "can't safely proceed." List them, and for
each, identify the exact caller-side check that turns that `null` into a
halt or a safe no-op.

---

# PART 13 — Dry-Run, End to End

## 13.1 What is a dry-run, and why do we need one?

**Concept.** A dry-run exercises the EXACT same fill/verify code path as a
real run, with the ONE difference that the caller never invokes
`submitRecipe`. It's the mechanism that lets us prove "this recipe still
works" — or discover it doesn't — with zero real-world consequence.

**Why we need it**, three separate reasons:
1. **Learning-time proof** — a freshly-learned draft is worthless until
   something has actually tried it against the live form (Part 6.9's
   `dryFillDraft`).
2. **Ratification-time proof** — `ratify.ts` dry-fills before ever asking a
   human to confirm the submit locator (Part 18).
3. **Developer debugging** — `runner/src/dry-run.ts` is a standalone CLI a
   developer runs to see exactly what a recipe would do, with full console output.

## 13.2 What it does — and does NOT do

| Does | Does NOT |
|---|---|
| Resolve every locator, including submit (`probeRecipe`) | Click submit |
| Apply click/select/check steps directly | Escalate input tier if synthetic input "doesn't seem to work" |
| Drive fill/combobox/select-by-click steps through the real widget strategies | Fabricate a false "success" — a genuine miss is reported as a miss |
| Read back what actually persisted (`readBack`) | Trust that a set value "probably stuck" |
| (design-time only) fall back to picking a REAL offered option when the record's value is fabricated (`pickAnyOnMiss`) | Ever do that in a live operator run |

## 13.3 The complete lifecycle, file by file

```
probeRecipe(recipe)                     — read-only: does EVERY locator resolve, incl. submit?
        ↓
fillForm(recipe, record, {dryRun:true}) — click/select/check steps applied directly;
        ↓                                  fill/combobox/select-by-click steps deferred
(background.ts / dryFillDraft)          — the deferred steps driven via
        ↓                                  runFillStrategy/runComboboxStrategy/runSelectByClickStrategy
wait ~1200ms (let React settle)
        ↓
readBack(recipe)                        — what does each field ACTUALLY hold now?
        ↓
compare read-back vs. what was set      — a value that reverted is reported as a MISS,
                                            not a success — this is the whole point
```
This exact sequence appears, nearly verbatim, in THREE places: `runner/src/dry-run.ts`
(standalone CLI against a real page via CDP), `extension/src/learn/orchestrator.ts`'s
`dryFillDraft` (used both during learning and by `background.ts`'s on-demand
`DRY_RUN` message handler), and conceptually inside `ratify.ts`'s `fillLive`
before it ever asks a human to bless a submit locator.

### Interview Questions — Part 13

**Beginner**
1. What's the one thing a dry-run is structurally prevented from doing?
2. Why does dry-run wait ~1200ms before reading back values?

**Intermediate**
3. `probeRecipe` deliberately includes the submit locator even though
   dry-run never clicks it. Why check it at all, then?
4. What does `pickAnyOnMiss` do, and why is it explicitly forbidden outside
   design-time?

**Advanced**
5. If a field is set successfully but reads back differently a moment
   later, what does that PROVE about the widget, and what's the correct
   system response (report success or report failure)?

### Exercise
Trace one field through all three files that implement this lifecycle
(`runner/src/dry-run.ts`, `extension/src/learn/orchestrator.ts`'s
`dryFillDraft`, and `extension/src/background.ts`'s `dryRunProposal`). List
what's identical and what's different about how each one invokes the same
underlying strategy functions.

---

# PART 14 — The Codebase Map

Four packages, no shared `node_modules`/workspaces — each has its own
`package.json`. ~14,400 TypeScript lines total. Below, every file is
categorized so you know where to spend your attention:

> **CORE** — must understand deeply, will be asked about directly.
> **IMPORTANT** — should understand the role and general shape.
> **SUPPORTING** — understand conceptually; read only if you need to change it.
> **CONFIG** — know what it's for, don't memorize contents.
> **GENERATED/BOILERPLATE** — skip; it's produced by tools, not hand-designed.

## 14.1 `extension/` — the shipped Chrome extension

```
extension/
├── manifest.json                        CONFIG   — Part 2.2
├── build.mjs                            CONFIG   — 6 esbuild entry points
├── popup.html / learn.html / review.html CONFIG   — thin HTML shells
├── vitest.config.ts / vitest.setup.ts    CONFIG   — jsdom test harness (added this session)
├── dist/                                GENERATED — esbuild output, never hand-edited
└── src/
    ├── background.ts                     CORE      — the orchestrator (Part 4, 15)
    ├── content.ts                        CORE      — the content-script message router
    ├── runtime/                          CORE      — the deterministic run-time (Parts 8-13)
    │   ├── monitor.ts                     CORE      — stable public barrel
    │   ├── monitor.global.ts              CORE      — window.__voltusMonitor for the runner
    │   ├── types.ts, dom/, locator/,      CORE      — see extension/src/runtime/ARCHITECTURE.md
    │   │   filling/, submit/, verify/,               for the full internal map (this doc's
    │   │   widgets/, safety/, input/                 companion architecture doc, one level down)
    │   └── *.test.ts (27 files)           IMPORTANT — the test suite added this session
    ├── learn/                            CORE      — the design-time learner (Part 6)
    │   ├── orchestrator.ts                CORE
    │   ├── capture.ts                     CORE
    │   └── structural.ts                  IMPORTANT
    ├── messaging/
    │   ├── dom-bridge.ts                  IMPORTANT — run-time DomBridge over chrome.tabs.sendMessage
    │   └── learn-bridge.ts                IMPORTANT — design-time LearnBridge, same pattern
    └── ui/
        ├── popup.ts                       IMPORTANT — run-time control panel (Part 14.4)
        ├── learn.ts                       IMPORTANT — Learning Workspace panel
        └── review.ts                      IMPORTANT — proposal review/ratify dashboard
```

## 14.2 `shared/` — the contract + pure logic, used by BOTH extension and runner

```
shared/
├── recipe.ts               CORE      — Part 5. The Zod contract.
├── success-check.ts        CORE      — the 4-condition success evaluator (Part 11)
├── widget-strategies.ts    CORE      — Part 9.3. TrustedInput/DomBridge, the 3 strategies
├── locator-ladder.ts       CORE      — Part 10. Builds locator chains at learn time
├── self-schema.ts          IMPORTANT — Part 6.6. CSV-free binding
├── form-model.ts           IMPORTANT — deterministic widget classification (Part 6)
├── coverage.ts             IMPORTANT — step assembly + the coverage gate (Part 6.7)
├── structural-core.ts      IMPORTANT — the pure exploration core, shared by both design-time drivers
├── form-state.ts           IMPORTANT — structural signatures/hashing (Part 6.4)
├── rule-inference.ts       SUPPORTING — G4 rule model (Part 6.5)
├── name-resolver.ts        SUPPORTING — evidence-fusion naming (Part 6.3)
├── exploration-policy.ts   SUPPORTING — control classification + policy (has unwired scaffolding — Part 6.4's honesty note)
├── widget-contract.ts       SUPPORTING — F6 contract derivation (Part 11.5)
├── draft-success-check.ts   SUPPORTING — infers a successCheck from a captured confirmation page; NOT called from the main capture/explore pipeline
└── recipe.test.ts           IMPORTANT — the ONLY test file that lives in shared/ itself.
                                          Every other shared/ module above is tested by
                                          cross-package import FROM runner/src/*.test.ts
                                          (see 14.3 below and Part 17) — not from a test file
                                          sitting next to the module. If asked "where's
                                          form-state.ts tested," the honest answer is
                                          "runner/src/form-state.test.ts," not "shared/."
```

## 14.3 `runner/` — the CDP/Playwright developer toolbox (design-time only, not shipped)

```
runner/src/
├── trusted-input.ts      CORE (for Part 7)  — cdpTrustedInput, monitorDomBridge
├── dry-run.ts            CORE               — dry-run CLI (Part 13)
├── ratify.ts             CORE               — human-approval CLI (Part 18)
├── extract.ts            IMPORTANT          — Playwright-side capture (twin of learn/capture.ts)
├── structural-explorer.ts IMPORTANT         — CDP-side exploration driver
├── recipe-store.ts       IMPORTANT          — versioned commit logic
├── normalize.ts          SUPPORTING         — v1-pipeline aria-snapshot parser
├── learn.ts / learn2.ts  SUPPORTING         — v1 vs v2 learn CLIs (Part 6, v2 is current)
├── explore.ts / explore2.ts SUPPORTING      — active-state exploration CLIs
├── probe-widget.ts / probe-widgets.ts SUPPORTING — F6 probing (library + CLI)
├── inspect.ts            SUPPORTING         — ad-hoc DOM diagnostic tool
├── capture-model.ts      SUPPORTING         — "preview the structured model" CLI
├── mock-check.ts         IMPORTANT          — automated safety-proof suite (Part 12)
├── trace.ts              SUPPORTING         — deep forensic fill-pipeline tracer
└── *.test.ts (20 files)  IMPORTANT          — ~196 tests total per project notes. Covers BOTH
                                                runner-specific logic (csv, dedupe-steps,
                                                phone-verify, verify-gate, recipe-store,
                                                activation, coverage-gate, normalize) AND —
                                                cross-package — most of shared/'s modules:
                                                locator-ladder, name-resolver, form-model,
                                                form-state, rule-inference, exploration-policy,
                                                structural-explorer (re-exports structural-core),
                                                widget-contract, self-schema, success-check,
                                                draft-success-check. See Part 17.
```

## 14.4 `backend/` — the Express server (design-time AI + storage, zero run-time role beyond serving recipes/records)

```
backend/src/
├── server.ts                       CORE      — Part 18
├── routes/
│   ├── design-time.ts               CORE      — /map-model, /map-fields, /sample-values,
│   │                                            /explore-suggest, /classify-widget,
│   │                                            /strategy-overrides, /trace, /learn-report, /ai/ping
│   ├── proposals.ts                 CORE      — the ratify/reject state machine (Part 4.4/6)
│   ├── recipes.ts                   IMPORTANT — GET list/one
│   ├── records.ts                   IMPORTANT — GET list/one (CSV rows)
│   └── record-schema.ts             SUPPORTING — optional "bind to my DB columns" mode
├── services/
│   ├── model.ts                     CORE      — Gemini call, AI_DEBUG (Part 18)
│   ├── proposal-store.ts            CORE      — flat-file proposal/recipe persistence (Part 18)
│   ├── map-model.ts / map-fields.ts IMPORTANT — the two binding paths (v2 / v1)
│   ├── strategy-overrides.ts        IMPORTANT — the two dropdown-flip guards (Part 6/9)
│   ├── sample-values.ts             IMPORTANT — dry-run value synthesis
│   ├── explore-suggest.ts           SUPPORTING — AI-guided exploration fallback
│   ├── classify-widget.ts           SUPPORTING — unknown-widget strategy resolver
│   ├── record-schema.ts / records.ts SUPPORTING — CSV adapters
│   ├── recipe-store.ts              IMPORTANT — read-side of the versioned store
│   └── validate.ts                  SUPPORTING — draft/binding/submit-candidate gates
└── lib/config.ts, logger.ts, http.ts CONFIG   — plumbing
```

### Interview Questions — Part 14

**Beginner**
1. Which package is NOT part of what actually ships to the operator's browser?
2. Name the one file every external consumer of the runtime imports.

**Intermediate**
3. `shared/` has no `node_modules` link to either `extension/` or `runner/` —
   how do both packages actually get its code? (Hint: check the relative
   import paths, e.g. `../../../shared/recipe.js` — this is plain filesystem-relative
   ESM importing across sibling package directories, not a published npm package.)

**Advanced**
4. If you had to delete ONE whole top-level folder and lose the least
   capability, which would it be, and what would you lose?

### Exercise
Using ONLY this map (no re-reading source), predict which file you'd open
first to answer: "why did this dropdown field fail to fill." Then go check —
were you right?

---

# PART 14B — Deep File Walkthroughs (CORE files)

For each, in the required order: why it exists → problem solved → imports →
types → functions → control flow → dependencies → runtime behavior → common
bugs → interview questions. (Files already fully covered by their own
Parts above are summarized here with a pointer, not repeated.)

## `extension/src/background.ts` (479 lines)

**Why it exists.** The ONLY piece of the extension that can BOTH call the
backend over HTTP AND message the content script — i.e., the orchestrator
that ties design-time and run-time together across process boundaries.

**Why a service worker needs `chrome.storage.session` instead of module-level
variables** — the file's own top comment: *"A SERVICE WORKER: Chrome stops it
when idle, so run state lives in chrome.storage.session, which survives the
worker being stopped and restarted mid-booking."* This is a genuinely
MV3-specific gotcha: any plain `let activeRun = ...` would silently vanish if
Chrome killed the worker between "fill" and "submit."

**Key types:** the `Message` discriminated union (13 variants — Part 3),
`ActiveRun { portalId, formId, recordId, dryRun, recipe, phase }`.

**Control flow of `startRun` (the run-time entry point):**
```
fetch recipe + record from backend
  ↓
persist ActiveRun (phase: 'filling') to chrome.storage.session
  ↓
sendToTab({type:'RUN', ...})           — content script's fillForm (click/select/check, in-page)
  ↓
for each combobox/fill/select-by-click step:
    skip if optional AND not present on the page (fieldPresent)
    else drive via runComboboxStrategy / runFillStrategy / runSelectByClickStrategy
  ↓
if (!dryRun && result.ok):
    poll submitPoint() up to 30s for {ready:true}
    click, wait, Enter-fallback if the click didn't commit, wait
    ask content script for checkSuccess()
  ↓
persist result, return to popup
```

**Common bugs, from the debugging playbooks (Part 16):** "the page did not
respond" (content script not injected / tab navigated away mid-message —
`sendToTab` resolves `null` on `chrome.runtime.lastError`), a step declaring
`inputTier:'cdp'` (throws — Part 9.1), a service-worker restart mid-run
(handled by `chrome.storage.session`, but ONLY if you remembered to persist
before every state transition — check `setActiveRun` call sites if debugging
a "lost my run" bug).

**Interview questions:** Why can't `background.ts` touch the DOM directly?
Why is `ActiveRun` persisted to `chrome.storage.session` rather than
`chrome.storage.local`? (Session storage is cleared when the browser closes —
matches the lifetime of "one operator session," and per-tab run state
shouldn't outlive the browser restart.)

## `extension/src/content.ts` (160 lines)

**Why it exists.** The Chrome-facing glue — translates `chrome.runtime`
messages into calls on the pure `runtime/monitor.ts` functions and
`learn/capture.ts` functions. Its own comment: *"It does NOT act on its own —
nothing happens until the operator presses the button in the popup."* The one
exception, `resumeIfMidRun()`, only re-checks the outcome of a submit THIS
extension itself already performed (handles the "popup closed during
navigation" case).

**Control flow:** one big `switch (message.type)` — every `RUN`/`SUBMIT`/
`CHECK`/`DOM_*`/`LEARN_*` message type maps to exactly one function call,
`sendResponse`'d back.

**Interview question:** why does `DOM_SUBMIT_POINT` `return true` from the
listener instead of calling `sendResponse` synchronously? (It's async —
spans two animation frames — so the message channel must be kept open;
returning `true` from a `chrome.runtime.onMessage` listener is the MV3
signal for "I'll call sendResponse later.")

## `extension/src/learn/orchestrator.ts` (932 lines) and `capture.ts` (518 lines)

Fully covered in Part 6. One thing worth calling out here specifically since
it's a common "why is this file so big" interview setup: **this file has NOT
yet been through the same modularization pass `runtime/monitor.ts` went
through this session** (see this repo's `extension/src/runtime/ARCHITECTURE.md`
for what that refactor looked like). If asked "would you refactor this," the
honest answer is yes, using the exact same method already proven on
`monitor.ts` — discover responsibilities (capture vs. explore vs. bind vs.
assemble vs. dry-run), extract into `learn/capture/`, `learn/explore/`,
`learn/bind/` etc., preserve the exact public API, backfill tests first since
none exist yet for this file either.

## `shared/recipe.ts` (361 lines) and `shared/widget-strategies.ts` (348 lines)

Fully covered in Parts 5 and 9. These are the two files I'd bet money you get
asked to open cold in an interview — know them line-by-line.

### Interview Questions — Part 14B

1. Why does `background.ts` re-check `submitPoint` even after a successful
   click, before deciding the run is done? (The Enter-fallback — Part 12.5's
   actionability polling combined with "click didn't commit" detection.)
2. What's the ONE thing `content.ts` does completely on its own, without
   being asked? Why is that safe?

### Exercise
Pick any ONE function from `background.ts` you haven't traced yet, and
write out its full call chain down to the DOM, using this document's earlier
Parts to identify each layer it passes through.

---

# PART 15 — Execution Traces

## Scenario 1 — Operator runs a ratified recipe (live submit)

```
Operator clicks "Fill and submit" in popup.ts
  ↓
popup.ts sends {type:'START_RUN', tabId, portalId, formId, recordId, dryRun:false}
  ↓
background.ts: handle() → startRun()
  ↓  fetch GET /recipes/:portalId/:formId  (backend → recipe-store.ts → reads formId.json)
  ↓  fetch GET /records/:portalId/:formId/:recordId (backend → records.ts → CSV row)
  ↓  setActiveRun(tabId, {phase:'filling'})  → chrome.storage.session
  ↓
sendToTab(tabId, {type:'RUN', recipe, record, dryRun:false})
  ↓
content.ts: case 'RUN' → fillForm(recipe, record, {dryRun:false})
  ↓  resolveOne(readySelector) — form actually loaded? if not → halted, returned to background
  ↓  for each step: fill/combobox deferred; click/select/check applied directly via applyStep
  ↓  returns FillResult{ok, phase:'filled', steps[]}
  ↓ (back in background.ts)
for each fill/combobox/select-by-click step:
  ↓  fieldPresent check for optional steps (messagingDomBridge → content.ts DOM_RECT_OF → rectOf)
  ↓  runFillStrategy / runComboboxStrategy / runSelectByClickStrategy
  ↓    → controlPoint (guarded click point) → syntheticClickAt → clearControl → syntheticType
  ↓    → readControl → verifyMatch → merge into result.steps
result.ok = every step ok?
  ↓
if result.ok: poll submitPoint() until {ready:true} or 30s timeout
  ↓  syntheticClickAt(point) → wait 800ms → re-check submitPoint (Enter-fallback if still ready)
  ↓
sendToTab(tabId, {type:'CHECK', recipe})
  ↓  content.ts: checkSuccess(recipe) → resolveOne(successCheck.readFrom) → evaluateSuccess(text, check)
  ↓
background.ts persists outcome, clears ActiveRun, returns to popup
  ↓
popup.ts renders the result card
```

## Scenario 2 — Operator learns a brand-new form

```
Operator opens Learning Workspace (learn.ts), types a formId, presses "Learn this form"
  ↓
learn.ts sends {type:'START_LEARN', tabId, portalId, formId, csv?, hint?, deepExplore}
  ↓
background.ts: startLearn() → sets status 'running' in chrome.storage.session,
                creates a cancel token, calls learnForm(opts) UN-AWAITED (returns immediately)
  ↓
learn/orchestrator.ts: learnForm()
  Step 0: formMeta() via messagingLearnBridge → content.ts LEARN_META → capture.ts captureFormMeta()
  Step 1: exploreReveals() [if deepExplore] — discoverTriggers() + enumerateControlInteractions(),
          walk()/revert()/re-diff loop, backed by messagingLearnBridge + messagingDomBridge
  Step 1b/1c: POST /classify-widget, POST /strategy-overrides for unresolved controls
  Step 2: selfSchemaBinding(controls)  [default]   OR   POST /map-model with a CSV  [bind mode]
  Step 2b: POST /sample-values  (dry-run-only synthetic data)
  Step 3: probeContracts() — types a probe value per combobox, LEARN_PROBE_OBSERVE, deriveContract()
  Step 4: assembleSteps() + computeCoverage() + draftRecipeSchema.safeParse()
  Step 5: [deepExplore] exploreStructural() → inferRules()
  Step 6: dryFillDraft() — RUN(dryRun:true) + widget strategies + readBack()
  Step 7: POST /proposals  (backend: proposal-store.ts saveProposal() → writes JSON file)
  ↓
onProgress fires throughout → pushed into status.progress → learn.ts's poll() renders it live
  ↓
learn.ts renders the outcome card; operator can edit dry-run values, re-learn, or ratify
```

## Scenario 3 — Human ratifies a proposal

```
review.ts (or learn.ts): operator clicks "Ratify"
  ↓
fetch POST /proposals/:id/ratify  { successCheck?, healingPolicy?, entryUrl? }  — DIRECT to backend,
       bypassing background.ts entirely (review.ts's own comment: "no page/DOM access, only our own API")
  ↓
backend: routes/proposals.ts → services/proposal-store.ts ratifyProposal()
  ↓  nextVersion() scans existing formId.vN.json files
  ↓  assembles a FULL Recipe (adds version/createdBy:'human'/createdAt/healingPolicy/successCheck)
  ↓  recipeSchema.parse() — hard validation gate; throws (422-style) if invalid
  ↓  writes formId.vN.json (immutable) AND overwrites formId.json (the active pointer)
  ↓  mutates the proposal's own JSON: status:'ratified', ratifiedAt, ratifiedVersion
  ↓
review.ts reloads the list; the proposal now renders as ratified
  ↓
(separately, via the CLI) ratify.ts performs the SAME logical steps but interactively,
  with a mandatory typed y/yes confirmation before ever trusting the submit locator —
  this is the human-in-the-loop gate for the CDP/developer-onboarding path specifically
```

### Interview Questions — Part 15

1. In Scenario 1, name every process/context boundary crossed, in order.
2. In Scenario 2, which step is the ONLY one that calls an LLM if `csv` is provided?
3. In Scenario 3, why does `review.ts` talk to the backend directly instead
   of going through `background.ts`, when almost everything else does?

### Exercise
Re-draw Scenario 1 from memory, then check it against this section. Note
every place you got the ORDER wrong — that's exactly where your mental model
needs reinforcing.

---

# PART 16 — Debugging Playbooks

For each: symptoms → likely causes → what to inspect → tools/commands → logs
→ how to prove root cause → fix.

### 1. Extension doesn't load
- **Symptoms:** `chrome://extensions` shows an error, or nothing installs.
- **Likely causes:** `dist/` doesn't exist yet (never built), a manifest
  JSON syntax error, a missing icon file path.
- **Inspect:** the red error box on the extension card in `chrome://extensions`.
- **Commands:** `cd extension && npm run build` (must succeed with no esbuild errors first).
- **Fix:** re-run the build; if it fails, read the esbuild error — it names the exact file/line.

### 2. Content script doesn't execute
- **Symptoms:** DOM_* messages time out; `chrome.tabs.sendMessage` never gets a reply.
- **Likely causes:** the page was open BEFORE the extension was installed/reloaded
  (content scripts only inject on NEW navigations after install); the URL
  doesn't match `http://*/*`/`https://*/*` (e.g., a `file://` page, or `chrome://`).
- **Inspect:** DevTools on the PAGE (not the extension) → Console — do you see
  any of our content-script code's own logs? → Sources → look for an
  injected content-script bundle in the page's script list.
- **Fix:** reload the tab (F5) after installing/reloading the extension.

### 3. Popup cannot communicate with background
- **Symptoms:** popup shows "backend off" or hangs on load.
- **Likely causes:** backend not running (`cd backend && npm start`), or the
  service worker crashed.
- **Inspect:** `chrome://extensions` → "service worker" link → its own DevTools console.
- **Commands:** `curl http://localhost:4000/healthz` — should return `{"ok":true}`.
- **Fix:** start the backend; if the service worker shows a crash, read its
  stack trace — MV3 workers restart automatically on the next message, but a
  repeatable crash means a real bug in `background.ts`.

### 4. Locator cannot find field
- **Symptoms:** `StepResult.note === 'field not found'`.
- **Likely causes:** the field is inside a DIFFERENT dialog than `activeRoot()`
  picked (Part 10.4); the label text drifted; a repeated field needs
  `getByLabelNth` and doesn't have it.
- **Inspect:** `/trace` output (the backend console log, Part 4) shows the
  exact locator string tried and whether any fallback was attempted.
- **Prove root cause:** in the page's own DevTools console, manually run
  `document.querySelectorAll('label')` and search for the expected text —
  is it there at all? Does more than one match?
- **Fix:** update the recipe's locator (add/reorder fallbacks) via a re-learn
  or a hand edit, then re-ratify.

### 5. Field is found but value doesn't stick
- **Symptoms:** looks filled for a moment, then reverts to empty/old value.
- **Likely cause:** `announce()` wasn't called, or the widget is React-controlled
  and needs the trusted-input tier instead of `'native'` (Part 9.1-9.2).
- **Prove root cause:** in DevTools, set a breakpoint on the `input`/`change`
  listener (or just check: did `setNativeValue` run without a following
  `announce()`?).
- **Fix:** confirm `applyStep` calls both; if the widget genuinely needs
  trusted keystrokes, that's a widget classification, not a bug — re-probe it
  (F6) or hand-set `inputTier`.

### 6. Dropdown selects wrong option
- **Symptoms:** a DIFFERENT row got clicked (worst case: navigates away or
  opens the wrong record).
- **Likely cause:** the option search wasn't scoped tightly enough — matched
  something in the background page (Part 10.4/11.2's "Corporate Offices" bug).
- **Inspect:** does the recipe have a `widgetContract`? If not, the global
  heuristics (`OPTION_CONTAINERS`) are being used — check whether they're
  matching too broadly for this portal's markup.
- **Fix:** run F6 probing again (re-learn or `probe-widget.ts`) to derive a
  tighter `optionContainer`/`optionRow` for this specific widget.

### 7. React field reverts (the classic)
- **Symptoms:** identical to #5 — this IS #5's most common specific cause.
- **Prove root cause:** exactly Part 9.1's mechanism — check whether the
  value was set via `element.value = x` (wrong) vs. the native prototype
  setter (right).
- **Fix:** ensure `setNativeValue` is used, not a raw assignment.

### 8. CDP input fails (design-time only — `runner/`)
- **Symptoms:** `cdp.send('Input.dispatchMouseEvent', ...)` throws or times out.
- **Likely causes:** Chrome wasn't started with `--remote-debugging-port`;
  the CDP session was created on a page that already navigated away
  (sessions are per-page).
- **Inspect:** `chromium.connectOverCDP('http://localhost:9222')` — does that
  URL even respond? (`curl http://localhost:9222/json/version`)
- **Fix:** relaunch Chrome with the debug flag; re-attach after any navigation.

### 9. Dry-run says success but real execution fails
- **Symptoms:** `dry-run.ts`/`dryFillDraft` reports all held, but the live
  operator run (`background.ts`) fails the same field.
- **Likely causes:** the dry-run used a FABRICATED sample value that happened
  to be pickable (`pickAnyOnMiss`), while the real record's actual value
  isn't offered by the async search at all (Part 6.9/13.2's honest limitation
  — async server-search fields are a genuine open gap, per the project's own
  notes).
- **Prove root cause:** compare the dry-run's record values against the real
  record; check whether the field is an async-search combobox.
- **Fix:** there isn't a code fix for this one — it needs the operator to
  type a real search term via the editable dry-run values UI (`learn.ts`'s
  value editor), which is exactly why that UI exists.

### 10. Submit button cannot be found
- **Symptoms:** `submitRecipe`/`submitPoint` returns `null`; run halts with
  "the submit button could not be found."
- **Likely causes:** the submit locator drifted with no working fallback; the
  form isn't actually open (readySelector check should have caught this
  earlier — if it didn't, that's ITS OWN bug).
- **Inspect:** `probeRecipe`'s `submit` field in the trace log — resolved: false?
- **Fix:** re-probe/re-learn the submit locator; never hand-wave a "looks
  like Save" guess — the halt is correct behavior, not a bug to route around.

### 11. Submit button is found but not clickable
- **Symptoms:** `submitPoint` polls for 30s and never returns `{ready:true}`.
- **Likely causes:** genuinely disabled (required field still empty — a real
  upstream bug), covered by an overlay, or still animating in.
- **Inspect:** the `reason` field (`'disabled' | 'animating' | 'not visible' |
  'covered'`) tells you EXACTLY which actionability check is failing (Part 12.5).
- **Fix:** depends entirely on the reason — 'disabled' usually means a
  required field upstream didn't actually verify (check `result.ok` before
  this step ran); 'covered' means a stray overlay (Part 12.7's dialog guard
  should have caught this — check whether it ran).

### 12. Success check fails
- **Symptoms:** submitted, but `checkSuccess` returns `phase: 'failed'` or `'unknown'`.
- **Likely causes:** `readFrom` region isn't on the page (→ `'unknown'` —
  genuinely ambiguous, needs a human to verify manually); the confirmation
  regex doesn't match this booking's actual confirmation format; an error
  marker is present (a real business rejection, Part 4.4).
- **Inspect:** `evaluateSuccess`'s reason string tells you exactly which of
  the 4 conditions failed (Part 11 references `shared/success-check.ts` —
  it's unit-tested offline against recorded confirmation/failure pages).
- **Fix:** `'unknown'` needs manual verification, never automated retry;
  `'failed'` with an error marker present is a business error (Part 4.4) —
  route to a human queue, don't touch the recipe.

### Interview Questions — Part 16

1. Which of these 12 playbooks would you check FIRST if a field "looks
   filled in the screenshot but the recipe reports a miss"?
2. What's the ONE piece of evidence (mentioned across almost every playbook)
   that this project relies on for debugging instead of guessing? (The
   `/trace` evidence log — Part 4/18.)

### Exercise
Pick any ONE playbook above and reproduce it deliberately against a simple
test HTML page you write yourself (e.g., a React-controlled input you build
in 10 lines) — confirm the fix actually resolves the symptom you created.

---

# PART 17 — Testing

## What exists, and why, per suite

| Suite | Where | What's tested | Why it exists |
|---|---|---|---|
| `shared` vitest | `shared/recipe.test.ts` — literally the ONLY test file inside `shared/` itself | Recipe/draft-recipe schema validation (required-field enforcement, `activateWith`/`bindsTo` exclusivity, duplicate-locator detection, submit's literal-`false` idempotency) | The contract everyone depends on must be provably correct in isolation, with no DOM/network needed |
| `runner` vitest — but testing `shared/`'s OTHER modules | `runner/src/*.test.ts` (20 files: `locator-ladder`, `name-resolver`, `form-model`, `form-state`, `rule-inference`, `exploration-policy`, `structural-explorer`, `widget-contract`, `self-schema`, `success-check`, `draft-success-check` — each importing straight from `../../shared/*.js`) | Every `shared/` module Part 6/9/10/11 covers, EXCEPT `recipe.ts` itself | > **Honest, slightly surprising architectural fact:** most of `shared/`'s own logic is NOT tested from inside `shared/` — it's tested by cross-package import from `runner/`. If you're asked "where's this module's test suite," the file-system-obvious guess ("next to it, in `shared/`") is usually wrong. |
| `runner` vitest — runner-only logic | `runner/src/*.test.ts` (the other 8-9 files: `csv`, `dedupe-steps`, `phone-verify`, `verify-gate`, `recipe-store`, `activation`, `coverage-gate`, `normalize`) | F1-F4 locator/coverage/activation assembly logic, aria-snapshot normalization, the versioned recipe store | Design-time logic needs the same rigor as run-time — a bad classification silently produces a bad recipe |
| `extension` vitest + jsdom | `extension/src/runtime/**/*.test.ts` (27 files, 169 tests — added this session) | Every extracted runtime module: locator resolution, widget find/match/commit logic, synthetic input event shapes, actionability state machine, dialog-guard invariants | **Did not exist before this session** — the run-time had zero automated tests; `tsc --noEmit` plus manual Chrome testing was the only signal |
| `runner mock-check` | `runner/src/mock-check.ts` (not vitest — a standalone script) | An end-to-end safety proof against a locally-spawned mock portal + injected faults (moved submit button, renamed field, server error) | Proves the HALT-not-heal behavior mechanically, against a real (if fake) browser+DOM, not mocked |

**What a failure would mean, concretely, for the two most safety-critical
suites:**
- A `shared/recipe.test.ts` failure means the CONTRACT ITSELF is broken —
  every consumer (extension and runner) is affected simultaneously.
- A `mock-check.ts` failure on the "move-submit fault → HALT" check would
  mean the system might have just clicked a WRONG button in a real portal
  — this is the single test result you'd treat as a stop-ship signal.

**Why `extension/` had no tests until this session.** Historically, the
runtime's only regression signal was loading the unpacked extension and
running a real form — genuinely risky for a refactor. Adding `vitest` +
`jsdom` (this session) closed that gap for the modules that got extracted;
it has NOT yet been extended to `learn/orchestrator.ts`/`capture.ts`/
`background.ts`/the `ui/*.ts` files, which remain untested — an honest,
current gap (see Part 20's ledger).

### Interview Questions — Part 17

1. Why does the extension's test suite need `jsdom` while `shared`'s and
   `runner`'s don't?
2. Give one concrete example of a jsdom LIMITATION this project's tests had
   to work around (hint: `getClientRects()`, or the `MouseEvent`/`view`
   brand-check issue).
3. What would you prioritize testing next, given the honest gap above?

### Exercise
Run `cd extension && npx vitest run` yourself. Pick ANY one test file, read
it fully, and explain — for the specific function it tests — what real-world
bug that test would have caught if the function were subtly wrong.

---

# PART 18 — Backend

You know Express, so this is scoped to what's actually distinctive here.

## 18.1 The app, in full

```ts
const app = express();
app.use(express.json({ limit: '2mb' }));   // map-fields' page snapshot can be large
app.get('/healthz', (_req, res) => res.json({ ok: true }));
app.use('/recipes', recipesRouter);
app.use('/records', recordsRouter);
app.use('/record-schema', recordSchemaRouter);
app.use('/proposals', proposalsRouter);
app.use('/', designTimeRouter);            // mounted at ROOT — its paths are literal top-level paths
app.use(notFound);
app.use(errorHandler);                     // always last
```
Express **5** (not 4) — notably, Express 5 forwards thrown/rejected errors
from async route handlers to the error middleware automatically (Express 4
needed manual `next(err)` calls everywhere). Port defaults to `4000`
(`config.port`, overridable via `PORT` env var).

> **Honesty callout:** there is **no CORS middleware anywhere** in this
> backend. In practice this works because every caller (`background.ts`,
> `popup.ts`'s design-time launchers, `review.ts`, `learn.ts`) runs as
> EXTENSION code, and extension-context requests aren't subject to the same
> browser CORS enforcement a normal web page's `fetch` would be (extensions
> with host permissions can fetch cross-origin). If this backend were ever
> called from a plain web page instead, CORS would need adding. > **There is
> also no authentication/session layer at all** — no `passport`, no JWT, no
> API key check on any route. This is an appropriate simplification for a
> local-only, single-operator developer tool; it would need addressing before
> ever being exposed beyond `localhost`.

## 18.2 Routes, organized by what they're FOR

| Concern | Routes | Files |
|---|---|---|
| Serving ratified recipes/records to the run-time | `GET /recipes`, `GET /recipes/:portalId/:formId`, `GET /records/...`, `GET /record-schema/...` | `routes/recipes.ts`, `routes/records.ts`, `routes/record-schema.ts` |
| The proposal state machine | `POST /proposals`, `GET /proposals`, `GET /proposals/:id`, `POST /proposals/:id/ratify`, `POST /proposals/:id/reject` | `routes/proposals.ts` → `services/proposal-store.ts` |
| AI-assisted design-time steps | `POST /map-model`, `POST /map-fields`, `POST /sample-values`, `POST /explore-suggest`, `POST /classify-widget`, `POST /strategy-overrides` | `routes/design-time.ts` → the matching `services/*.ts` |
| Diagnostics (store NOTHING) | `POST /trace`, `POST /learn-report`, `GET /ai/ping` | `routes/design-time.ts` — pure `console.log` sinks + a model connectivity check |

## 18.3 The AI call, exactly

```ts
const AI_DEBUG = process.env['AI_DEBUG'] !== '0';   // ON by default — full prompt+reply logged
...
const response = await fetch(`${config.model.endpoint}/${config.model.name}:generateContent`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.model.apiKey },
  body: JSON.stringify(body),
});
```
Model: **Gemini `gemini-3.1-flash-lite`** by default (`GEMINI_MODEL` env var
overrides). The key is read ONCE from `backend/.env` at process start
(`config.model.apiKey`) and sent **only in a request header, never a URL** —
the code's own comment: *"URLs get logged; secrets should not."* The key
never reaches the extension or the browser at all — every AI call is
proxied through this backend specifically so the key stays server-side.
> **SAFETY/SECURITY INVARIANT.**

## 18.4 The proposal state machine, precisely

```
'proposed'  --ratifyProposal-->  'ratified'   (writes formId.vN.json + overwrites active formId.json pointer)
'proposed'  --rejectProposal-->  'rejected'   (kept for audit; never auto-deleted)
```
`ratifyProposal` throws (409) if the proposal is already `'ratified'` —
ratification is a one-way, one-time transition per proposal.

## 18.5 Storage — the honest answer

> **There is no database.** `dependencies` in `backend/package.json` are
> only `express` and `csv-parse` — no `pg`/`mongodb`/`sqlite`/ORM of any
> kind. Everything is **flat JSON/CSV files on disk**, read/written with
> Node's synchronous `fs` API:
> ```
> portals/<portalId>/proposals/<id>.json          — one file per proposal, rewritten on ratify/reject
> portals/<portalId>/recipes/<formId>.vN.json      — immutable, one per version, never overwritten
> portals/<portalId>/recipes/<formId>.json         — the "active" pointer the run-time reads
> portals/<portalId>/data/*.csv                     — "records" (the stand-in database)
> ```
> `services/proposal-store.ts`'s own comment: *"the only place that touches
> proposal files, and the only backend writer of committed recipes."*
> `listProposals()`/`listRecipes()` re-read the directory tree from disk on
> EVERY call — there's no in-memory cache. This is a legitimate, deliberate
> simplicity choice for a single-operator local tool, not an oversight — but
> know the honest tradeoff if asked: no concurrent-write safety beyond
> whatever the OS filesystem gives you, and no query capability beyond "read
> this exact file."

### Interview Questions — Part 18

**Beginner**
1. What does the backend use instead of a database?
2. Where does the Gemini API key live, and where does it NEVER go?

**Intermediate**
3. Why is `AI_DEBUG` on by default? What's the tradeoff of logging full
   prompts/replies?
4. Explain the proposal state machine's three states and their transitions.

**Advanced**
5. This backend has no auth and no CORS middleware. Is that a bug? Under
   what deployment assumption is it fine, and what would have to change if
   that assumption stopped holding?
6. `/trace` and `/learn-report` store nothing — they're pure logging sinks.
   Why build dedicated ROUTES for that instead of just... logging from the
   extension's own DevTools console?

### Exercise
Trace exactly what happens on disk, file by file, from `POST /proposals`
through to `POST /proposals/:id/ratify` — name every file written and in
what order.

---

# PART 19 — Interview Mode

## "What did you build?" — a natural 2-minute answer

> "I built an RPA system that fills out and submits forms on logistics
> booking portals — the kind of login-gated React apps where every portal is
> different and there's no API. It's a Chrome extension that runs inside the
> operator's own already-logged-in browser tab — there's no separate
> automated browser and it never touches login, so we're not fighting the
> portal's auth at all.
>
> The interesting engineering problem was: how do you make browser automation
> SAFE and PREDICTABLE, given real forms use custom dropdowns, React
> controlled inputs that fight direct DOM writes, and a submit button that you
> genuinely cannot click twice. I split the system into two halves that run
> at completely different times. A design-time half watches a form once —
> partly deterministic (classifying widgets, discovering fields that only
> appear conditionally), partly AI-assisted for the one genuinely fuzzy
> decision, matching a data column to a control — and produces a draft
> recipe that a human has to explicitly approve before it's ever live. The
> other half, the actual run-time, is completely deterministic: given an
> approved recipe, it resolves locators with fallback chains, fills fields
> using the right input strategy for each widget — synthetic events for most
> things, with the transport decided once at learn time and never escalated
> live — verifies every value actually stuck before it ever touches Submit,
> and only then submits, once, with real actionability checks ported from
> Playwright's own click-safety algorithm.
>
> I recently also led a full architectural refactor of the run-time module —
> it had grown to a 1200-line file mixing a dozen responsibilities — into
> about 20 small, single-purpose files with a clean dependency direction,
> added a test suite from zero (169 tests), and proved the public API and a
> cross-package contract stayed byte-for-byte identical the whole way through."

## "Explain the architecture in 5 minutes"

> "Three planes. **Design-time** is where AI runs, but narrowly — it captures
> a form's controls deterministically, explores conditional states by
> probing and reverting, classifies widgets with fixed rules, and calls an
> LLM for exactly one decision: which data column binds to which control. By
> default it doesn't even need that — self-schema binding derives a field
> name from the control's own label, so there's no guess at all. The output
> is a draft, validated against a Zod schema, queued as a proposal — nothing
> executes against a live form from this yet.
>
> A human reviews and ratifies that proposal — that step is a hard gate, not
> a formality: ratifying assembles a full recipe, versions it immutably on
> disk, and from that point on the recipe is trusted.
>
> **Run-time** is the second plane, and it's completely deterministic — zero
> network calls, zero AI, same code path every time. It resolves each
> locator through an accessibility-first fallback chain scoped to whatever
> modal is open, applies each field with the input tier that was measured and
> recorded at learn time — plain native-setter writes for simple fields,
> full synthetic event sequences for interactive widgets, with real CDP input
> reserved for widgets that specifically need browser-trusted events — reads
> back what actually persisted rather than trusting the write, and only
> then, after every field verifies, does the one truly dangerous thing: click
> Submit, exactly once, gated behind the same attached/visible/stable/enabled/
> hit-tested actionability checks Playwright itself uses.
>
> The third plane, **self-healing**, isn't built yet, but it's designed in —
> the schema itself has a `healingPolicy` whose `neverAutoHeal` list is
> required to contain 'submit', enforced by the type system, not a
> convention. A locator that starts failing due to portal drift is a
> candidate for automatic repair; a portal REJECTING a booking is a business
> error that must always go to a human. Every layer of this system is built
> around that one distinction: cheap, retryable actions get automated
> confidently; the one irreversible action gets every safety check we could
> reasonably build, and is never allowed to guess."

## Deep Technical Questions

### Beginner (25)

1. **What is a content script?** JS Chrome injects into matching pages so
   an extension can read/modify that page's DOM. Ours: `content.ts`.
2. **What is a service worker in MV3, and what's the catch?** The
   background script; Chrome can kill it when idle, so state must be
   persisted (`chrome.storage.session`), not held in variables.
3. **What does `manifest_version: 3` mean here?** We're on the current
   extension platform generation, using a service worker instead of a
   persistent background page.
4. **Why do we need BOTH `permissions` and `host_permissions`?** `permissions`
   grants Chrome API access (`storage`,`tabs`,`sidePanel`); `host_permissions`
   grants which WEBSITES we can inject into / message.
5. **What is the DOM?** The live, in-memory tree of objects representing a
   page's structure, which JS can read and mutate.
6. **What does `dispatchEvent` do?** Fires a synthetic event on an element,
   running any attached listeners, with `isTrusted: false`.
7. **What is `isTrusted`?** A read-only event flag, `true` only for events
   the browser itself generated from real hardware input.
8. **Why can't `element.value = x` be trusted to work?** On a React-controlled
   input, React's own internal record of the value doesn't update, so the
   next re-render can overwrite the change.
9. **What is a locator, in our system?** A string describing how to find
   one element — `getByLabel:...`, `getByRole:...`, or a bare CSS selector.
10. **What is a recipe?** A versioned JSON document describing exactly how
    to fill and submit one portal's form.
11. **What is a draft recipe, and how does it differ from a full recipe?**
    What the learner can OBSERVE — no `successCheck`/`healingPolicy`/version/
    provenance, which are added only on ratification.
12. **What are the three planes?** Design-time (AI-assisted learning),
    run-time (deterministic replay), self-healing (not built).
14. **What's the difference between `interface` and `type` in this codebase?**
    `interface` for plain shapes, `type` for unions/derived types.
15. **What does `import type` do?** Imports only for type-checking; erased
    entirely at compile time.
16. **What is Zod, and why do we use it?** A schema library giving both
    runtime validation and a derived static type from one definition — needed
    because part of a recipe is authored by an LLM.
17. **What does `getClientRects().length > 0` check?** Whether an element is
    actually rendered/visible right now — our universal visibility test.
18. **What is `activeRoot()`?** The currently-open modal dialog if one
    exists, else the whole document — everything scopes searches to it.
19. **Why does `fillForm` never call `submitRecipe`?** They're deliberately
    separate functions/calls — filling never implies submitting.
20. **What is a dry-run?** Running the full fill+verify pipeline without
    ever calling submit.
21. **What does `readBack` do?** Reads what a field ACTUALLY holds right now,
    to catch a value that was set but didn't persist.
22. **What is CDP?** Chrome DevTools Protocol — the JSON-RPC protocol
    DevTools/Playwright/our `runner/` use to control a real Chrome instance.
23. **Does the shipped extension use CDP?** No — only `runner/`, a separate
    design-time developer tool.
24. **What database does the backend use?** None — flat JSON/CSV files on disk.
25. **Where does the Gemini API key live?** Only in the backend's `.env`,
    sent in a request header, never reaching the browser.

### Intermediate (25)

1. **Walk through exactly what happens when you call `setNativeValue` then
   `announce` on a React input.** The native setter bypasses React's own
   value-tracking wrapper and writes the true underlying value; `announce`
   then dispatches `input`/`change` so React's `onChange` actually fires and
   picks up the mismatch between what it thought the value was and what it
   now reads.
2. **Why is `inputTier` decided at learn time and never escalated at run
   time?** So production behavior can never silently differ from what the
   dry-run that approved the recipe actually proved.
3. **Explain the locator fallback chain's ordering.** Accessibility-first
   (`getByLabel`/`getByRole`) as primary, structural CSS as fallback —
   absorbs most portal drift without needing AI, and prefers what survives
   redesigns best.
4. **Why does `activeRoot()` matter for safety, not just correctness?**
   Without it, a search can resolve into the BACKGROUND page behind an open
   modal — a proven incident (a background list cell got clicked instead of
   a dropdown option).
5. **What's the coverage gate, and what specifically does it prevent?**
   Every CSV column must land in mapped/pending/unmatched — prevents a
   column being silently dropped with no record of it.
6. **Why is self-schema binding the default over LLM binding?** It removes
   the one genuinely fragile step (CSV↔form guessing) entirely by deriving
   each field's name from the control's own label — binding becomes
   identity, not a guess.
7. **What does `usedFallback: true` on a `StepResult` signal, and to whom?**
   The step still worked, but on a fallback locator — a drift signal a
   future healing plane would consume.
8. **Why do we reimplement Playwright's actionability checks by hand in
   `dom/actionability.ts` instead of using Playwright's own `locator.click()`?**
   Playwright only runs in Node (`runner/`); the content script driving the
   operator's real tab has no access to it, so the same safety logic had to
   be ported into plain DOM code.
9. **What's the difference between `resolveOne` and `resolveChain`?**
   `resolveOne` resolves ONE locator string; `resolveChain` tries a
   locator's primary then its fallbacks in order.
10. **Why does typing happen character-by-character instead of setting the
    whole string at once?** Fidelity — an autocomplete that searches-as-you-type
    needs to observe each intermediate value; a widget's `keydown`
    `preventDefault()` should suppress a character exactly like a real key would.
11. **Why are constrained inputs (date/number) the one exception to
    character-by-character typing?** A partial value like "2023-" is invalid
    and gets rejected mid-type, so the whole value is set once instead.
12. **What is `activationPath`/an activation step, and why does `assembleSteps`
    topologically order them?** A fixed value used to re-create a conditional
    state (revealing gated fields) — ordering guarantees a trigger always
    runs before the fields it reveals.
13. **Why does `closeStrayDialog` take a `protectSelector`?** So it can
    positively identify and NEVER close the dialog it's supposed to be
    filling — only a different, newer dialog is ever a candidate.
14. **What's the actual difference between `dom-bridge.ts` and `learn-bridge.ts`'s
    error-handling philosophy?** `dom-bridge.ts` resolves with a safe fallback
    on failure (a run-time interaction retry can tolerate a degraded step);
    `learn-bridge.ts` rejects (a capture failure should stop the pipeline,
    not silently continue with bad data).
15. **Explain `controlSig`/`canonicalHash` and why a value change produces
    the same hash.** The signature encodes locator/widgetClass/visible/
    enabled/required — NOT the current value — so typing a different port
    name isn't treated as a new structural state, only a real control
    appearing/disappearing/changing is.
16. **What does `computeImpact`'s score formula weight most heavily, and is
    anything actually sorted by it?** `structural + 2×novelty + behavioral` —
    novelty (previously-unknown controls) is weighted double; nothing sorts
    by it, exploration is exhaustive and budget-capped, not prioritized.
17. **Why does the exploration loop have to PROVE a revert worked (re-hash),
    not just click the toggle again?** A probe that can't cleanly undo would
    leave the form in an unknown/dirty state for every SUBSEQUENT probe —
    better to stop that branch and report it than continue on bad ground.
18. **What's the difference between a "business error" and "locator drift,"
    mechanically?** Whether every REQUIRED locator still resolved — if yes,
    a failed submit is the portal's own rejection; if a required locator is
    missing, it's drift.
19. **Why does `submitPoint` check "enabled" both before AND after the
    two-frame stability wait?** State can change across those frames — a
    field might get filled/validated and the button might enable/disable in
    that exact window.
20. **What problem does F6 (`widgetContract`) solve that the global
    heuristics don't?** Deterministic, per-widget accuracy instead of relying
    on guessed class-name heuristics that can misfire on unusual markup —
    learned once, replayed exactly.
21. **Why is `pickAnyOnMiss` explicitly forbidden outside design-time?**
    Picking ANY offered option instead of the exact wanted value is only
    valid when proving a widget is drivable at all — in a real operator run,
    a value that isn't offered is a genuine, reportable miss.
22. **What does Express 5 change about error handling that this backend
    relies on?** Thrown/rejected errors from async handlers reach the error
    middleware automatically, without manual `next(err)` calls everywhere.
23. **Why is there no CORS middleware, and is that actually a problem?**
    Every real caller runs in extension context (not subject to page-level
    CORS); it would need adding only if a plain web page ever called this API.
24. **What's the honest limitation with async-search combobox fields at
    run time?** A fabricated dry-run value can legitimately return zero
    results from the server even when the field is perfectly drivable — the
    reliable fix is a human typing a real search term via the editable
    dry-run UI, not a code change.
25. **Why does `probeRecipe` check the submit locator even though it's
    read-only and never clicks it?** So a dry-run can catch "submit points
    at the logo" — a resolved-but-WRONG submit target — before a human ever
    trusts it.

### Advanced (25)

1. **Design defense: why split `fillForm` and `submitRecipe` into entirely
   separate functions instead of one function with a `shouldSubmit` flag?**
   A flag can be set wrong by a caller; a SEPARATE function that must be
   explicitly, additionally invoked has no "wrong value" failure mode — the
   only way to submit is to call the one function whose only job is submitting.
2. **The schema enforces `neverAutoHeal` must include `'submit'` and
   `submit.idempotent` must be literal `false`. Why encode safety rules in
   the TYPE SYSTEM rather than application logic?** Type-level enforcement
   fails at CONSTRUCTION time, for every consumer, permanently — you cannot
   accidentally forget the check in a new code path the way you could forget
   an `if` statement somewhere.
3. **Trace exactly how a recipe drifts from "still works" to "silently wrong"
   without the duplicate-locator check.** Two steps resolving to the same
   element means one field's data gets written to the OTHER field's control
   — both report `ok: true`, both look successful, and the actual booking
   has swapped data with no error anywhere.
4. **You're asked to add automatic locator healing. What's the SMALLEST
   safe first version, using only what already exists?** Consume the
   existing `usedFallback` + halt reasons as the drift signal; when a
   required locator's ENTIRE chain misses, attempt the SAME fallback-search
   logic already in `resolveChain` against a freshly re-captured control list
   (from `learn/capture.ts`), propose a NEW fallback, and — critically —
   route the proposal through the EXACT same human-ratification gate a fresh
   recipe uses, never auto-commit it.
5. **Why does the system measure `inputTier` per widget instead of just
   always using CDP-trusted input, which would always work?** Trusted input
   requires the `debugger` permission, which was deliberately removed once
   synthetic input proved sufficient — a smaller permission surface, no
   "being debugged" banner for the operator, and a genuinely simpler content-
   script-only architecture. Trusted input is kept only where MEASURED necessary.
6. **What's the actual architectural cost of NOT having a database, and when
   would it start to matter?** No concurrent-write safety beyond the
   filesystem, no query capability beyond "read this exact file," and
   `listProposals()`/`listRecipes()` re-scanning a directory on every call —
   fine for one operator/one machine; would need a real store the moment
   multiple operators or high proposal volume entered the picture.
7. **Defend the choice to make binding (LLM) separate from strategy
   classification (deterministic) as two different steps, rather than one
   LLM call that does both.** Binding is where ambiguity genuinely lives
   (label wording varies infinitely); HOW to drive a widget is a closed,
   enumerable decision your own code can get exactly right every time — asking
   an LLM to also decide that adds a NEW failure mode (a hallucinated action)
   to something that never needed to be uncertain.
8. **`computeImpact` produces a `score` that nothing consumes for
   prioritization. Is that a bug?** Not currently — the exploration loop is
   exhaustive and budget-capped rather than search-based, so nothing NEEDS a
   priority order today. It becomes a real gap only if/when forms get large
   enough that exhaustive probing under budget starts missing high-value
   controls — at which point wiring `score` into an actual priority queue
   would be the natural next step (and the field already exists to support it).
9. **Why does `exploration-policy.ts`'s effect-partition stability machinery
   exist but stay unused?** It's designed FOR a problem (huge enumerable
   lists — 200+ option dropdowns) the project likely hasn't needed to solve
   in production yet; it's forward-looking scaffolding, not dead code by
   accident — but until it's wired in, don't claim the system "handles" that
   case.
10. **What would you have to change to support a second concurrent
    operator?** The backend's flat-file store (per-proposal file writes are
    fine; but the run-state in `chrome.storage.session` is per-browser-profile,
    so two operators are naturally isolated there) — the real risk is two
    operators ratifying against the SAME formId's version sequence
    simultaneously; `nextVersion`'s directory scan has a race window.
11. **Why is `evaluateSuccess` a pure function, unit-tested with zero DOM,
    while `checkSuccess` (its DOM-aware wrapper) isn't tested the same way?**
    Separating pure logic from DOM-dependent glue lets the actual DECISION
    rule (4-condition confirm/fail logic) be tested exhaustively and fast,
    offline, against recorded fixture text — the DOM wrapper's only job is
    "find the text," which is thin enough to trust with lighter coverage.
12. **Is `describe()`'s "value/placeholder fallback" in the probe report a
    real bug?** Technically yes — `Element#textContent` is never `null`
    (only ever `''`), so the `??` chain in `describe()` never reaches
    `el.value`/`el.placeholder` for any leaf control. It's dead code, left
    unfixed deliberately during the recent refactor (behavior preservation),
    documented as a known finding rather than silently patched.
13. **Why does `applyStep` still contain a `'fill'` branch that `fillForm`
    can never actually reach?** Text-field steps are filtered out one level
    up (deferred to the trusted layer) before `applyStep` is ever called
    with one — the branch is inert code, again deliberately left in place
    rather than removed without a scoped decision to do so.
14. **How would you prove, to a skeptical staff engineer, that "what the
    dry-run proves is what ships"?** Point at `shared/widget-strategies.ts`:
    the SAME `runFillStrategy`/`runComboboxStrategy`/`runSelectByClickStrategy`
    functions are called from BOTH `runner/src/dry-run.ts` (Node/CDP) and
    `extension/src/background.ts` (production) — not similar code, the
    identical imported functions, parameterized only by which `TrustedInput`/
    `DomBridge` implementation is injected.
15. **What's the single biggest scaling risk in the current exploration
    algorithm?** It's a flat, exhaustive, single-hop pass — it does not chain
    probe A's resulting state into a NEW round of probing (no multi-hop
    graph traversal). A form whose interesting fields only appear after TWO
    sequential reveals (reveal A, then reveal B conditional on A) would need
    the caller (`orchestrator.ts`'s `exploreReveals`) to loop the whole
    exploration pass multiple times to find it — which it does do, but budget-
    capped per round, so very deep conditional chains are a real risk.
16. **Why validate a recipe with `.strict()` Zod objects instead of a
    looser schema that just ignores unknown fields?** An LLM-produced object
    with an unexpected extra field is a signal something's off (a
    hallucinated field name, a version mismatch) — `.strict()` surfaces that
    immediately as a validation error instead of silently discarding
    information that might have mattered.
17. **How does the system prevent a half-filled form from ever being
    submitted, structurally (not just "we check `result.ok`")?** There is no
    code path from `fillForm`'s return value to a submit call that doesn't
    pass through an explicit, separate, human-code-reviewable `if (!dryRun &&
    result.ok)` in `background.ts` — submitting isn't a possible SIDE EFFECT
    of any filling function, it requires a deliberate second call site.
18. **Contrast `dom-bridge.ts`'s degrade-gracefully philosophy with
    `learn-bridge.ts`'s fail-fast philosophy. When would you choose each in
    a new system?** Degrade-gracefully suits operations that are individually
    low-stakes and retryable (one widget interaction in a longer run);
    fail-fast suits a PIPELINE where a bad step corrupts every subsequent
    step's assumptions (capturing a wrong/incomplete control model poisons
    classification, binding, and coverage all at once).
19. **The recipe schema forbids a `click` action from having a `bindsTo`.
    Why does that specific combination matter enough to validate?** A click
    writes no value — allowing `bindsTo` on it would silently create a data
    field nothing ever gets checked against, and (worse) invites a future
    bug where someone assumes a click step's `bindsTo` means something.
20. **What's the actual boundary between "design-time tooling" and "shipped
    product" in this repo, and how would you explain it to someone who
    assumed `runner/` is part of the extension?** `runner/` is a completely
    separate Node package, run by a developer locally against a debuggable
    Chrome instance — it shares the `shared/` contract and (via
    `monitor.global.ts`) literally the same compiled run-time code, but it
    is never bundled into `extension/dist/` and never runs in the operator's
    browser session.
21. **How would you extend the coverage gate to catch a NEW kind of silent
    drop this system doesn't currently check for?** Add the new bucket
    explicitly to the `accounted` set construction in `computeCoverage`,
    and add a corresponding fixture test asserting a column landing in
    NEITHER the old buckets nor the new one still fails loudly — the whole
    point is that "silently accounted for nowhere" must always be impossible
    by construction, not by remembering to check.
22. **Why does the actionability check re-verify "enabled" via
    `aria-disabled`/`.disabled`/`hasAttribute('disabled')` all three, instead
    of picking one?** Different portals implement "disabled" differently —
    a native `<button disabled>`, an ARIA-only `aria-disabled="true"` on a
    styled div, or just the attribute present with no boolean value — any
    single check would miss real portals using the other two conventions.
23. **What does the recent runtime refactor's `window.__voltusMonitor`
    contract check prove about safe large-scale refactoring in general?**
    That a stable PUBLIC API boundary (verified mechanically — diffing the
    built bundle's export keys before/after) lets you completely reorganize
    internals with confidence, PROVIDED you treat that boundary as sacred and
    verify it explicitly rather than assuming "I didn't rename anything."
24. **If asked to justify NOT using a database for proposals/recipes, what's
    the strongest argument FOR eventually adding one, specifically?** Not
    performance — it's that flat files make it structurally easy to
    accidentally write partially, or race two writers, with no transaction
    boundary; a real store would buy ACID guarantees exactly where "did this
    recipe version actually commit correctly" matters.
25. **What's the most honest answer to "is this system production-ready"?**
    The run-time's safety architecture (Parts 11-13) is genuinely rigorous
    and mechanically proven (`mock-check.ts`'s injected-fault suite). The
    gaps that ARE real: self-healing isn't built, the extension's learner
    files (`orchestrator.ts`/`capture.ts`) haven't been through the same
    test-and-refactor treatment the run-time just got, and the backend has
    no auth/multi-operator story. None of those gaps are secretly hiding in
    the parts that actually touch "click Submit" — but they're real, and you
    should say so rather than oversell it.

## Architecture Defense — rapid-fire

| Question | One-line defense |
|---|---|
| Why Chrome Extension? | Run inside the operator's own logged-in session — no separate automated browser, no login automation, smallest possible footprint |
| Why Manifest V3? | It's the only platform Chrome currently accepts for new/updated extensions; MV2 is deprecated |
| Why Playwright (in `runner/`)? | Design-time developer tooling needs a real, scriptable, CDP-capable browser controller — Playwright is a clean layer over exactly that |
| Why CDP (in `runner/`)? | The one thing needed that plain DOM/synthetic events structurally cannot provide: genuinely trusted input, for MEASURING widget behavior at learn time |
| Why recipes? | Learn once, replay deterministically forever — auditable, versioned, no repeated AI cost/risk per run |
| Why AI only at design-time? | Confines non-determinism to a reversible, human-reviewed context; production behavior stays provable |
| Why deterministic run-time? | Same input → same behavior, every time — required for both safety and testability |
| Why not let the LLM control production execution? | An LLM can hallucinate a locator or action with no hard safety guarantee — unacceptable for a system that clicks real Submit buttons |
| Why locator fallbacks? | Absorb ordinary portal drift with zero AI call — accessibility-first primary, structural CSS as backup |
| Why dry-run? | Prove a recipe works with zero real-world consequence, structurally incapable of submitting |
| Why separate submit? | The one irreversible, non-idempotent action — isolated so nothing else can accidentally trigger it |
| Why read-back verification? | A set value that didn't persist looks identical to success unless you check — read-back is the check |
| Why synthetic input (by default)? | Proven sufficient for this project's real widgets, needs no `debugger` permission, keeps the operator a plain content script |
| Why trusted input (when needed)? | Some widgets gate real behavior on `isTrusted` — measured per widget, never assumed |
| Why structural exploration? | Discover conditional fields that only exist in some states — a static snapshot can't see them |
| Why NOT best-first search (today)? | It doesn't exist — exploration is exhaustive and budget-capped; be accurate about this if asked, don't claim a search algorithm that isn't there |
| Why snapshot "merging" (informally)? | Newly-revealed controls across multiple probes accumulate into one running model — the concept exists even though no function is literally named that |
| What happens when the portal changes? | A locator's fallback chain absorbs small changes; a bigger change halts the affected step (or the whole run, if required) rather than guessing |
| What happens when a locator breaks? | Halt with a reason; `usedFallback` on OTHER steps already tells you where drift is accumulating even before something fully breaks |
| How do you prevent dangerous clicks? | Hit-testing (`elementFromPoint`) confirms the click point still lands on the intended element at the moment of the click, not just when measured |
| How do you prevent submitting the wrong form? | `readySelector` proves the right form is even open before anything starts; `activeRoot()` scopes every resolution to the open modal specifically |

### Exercise
Pick any THREE rows from the Architecture Defense table and extend the
one-liner into a 45-second spoken answer, using specifics from the relevant
Part of this document (file names, real code, a real incident where
applicable).

---

# PART 20 — Cross-Cutting Exercises

Each Part above ended with a targeted exercise. These are bigger, span
multiple files, and are meant to be done AFTER you've been through the whole
roadmap once.

1. **Find where a locator is resolved.** Start at `extension/src/content.ts`'s
   `case 'RUN'`, follow it to `fillForm`, then to `resolveChain`, then all
   the way into `findByLabel`. Write down every file you passed through.
2. **Trace a fill operation, live.** Load the unpacked extension, open any
   simple HTML form (even a non-React one), open DevTools, and manually call
   `document.querySelector('input').value = 'x'` vs. the native-setter trick
   from Part 9 — watch what a `MutationObserver` or a manual `input`
   listener does (or doesn't) see in each case.
3. **Explain why `.value = x` can fail, out loud, in under 30 seconds,
   without looking at this document.**
4. **Find the submit safety boundary.** Identify the exact line in
   `background.ts` that is the ONLY call site of `submitRecipe`/the submit
   flow, and the exact condition guarding it.
5. **Trace a dropdown selection.** Follow a `combobox` step from
   `background.ts`'s `valueSteps` loop into `runComboboxStrategy`, into
   `controlPoint`, `clearControl`, `syntheticType`, `clickOption`,
   `readControl`, `verifyMatch`.
6. **Find where CDP enters the architecture.** Confirm, by reading imports
   (not guessing), that `extension/src/runtime/` has NO import of anything
   CDP-related, and that `runner/src/trusted-input.ts` is the ONLY file that
   calls `page.context().newCDPSession`.
7. **Find where a recipe is stored.** Trace `ratifyProposal` in
   `backend/src/services/proposal-store.ts` to the exact `writeFileSync`
   call(s) and the exact file paths it writes.
8. **Modify a safe part of the runtime.** Add ONE new unit test to
   `extension/src/runtime/widgets/dropdown/option-panels.test.ts` covering a
   case not already covered (e.g., a row exactly 80 characters long — the
   `isPlaceholderRow` boundary). Run it, watch it pass, then deliberately
   break the implementation and watch it fail — this proves the test is
   actually testing something.
9. **Break something on purpose, safely.** In a scratch copy, comment out
   the `announce()` call inside `applyStep`'s `'select'` branch and run the
   relevant test in `filling/apply-step.test.ts` — confirm it fails, and
   explain WHY, in this document's Part 9 vocabulary.
10. **Defend a design choice you initially disagree with.** Pick one rule
    from Part 12's safety invariants that seems overly cautious to you at
    first glance, and write two paragraphs: the strongest case FOR it, using
    a concrete failure scenario, and what you'd need to be true before you'd
    relax it.

---

# PART 21 — Honesty Ledger (consolidated)

Every LEGACY/ACCIDENTAL and honest-gap finding from this document, in one
place, so you have them ready if an interviewer specifically probes for
self-awareness about the codebase's weak spots.

| Finding | Where | Status |
|---|---|---|
| `applyStep`'s `'fill'` branch is unreachable from `fillForm` (filtered out one level up) | `filling/apply-step.ts` | LEGACY / ACCIDENTAL DESIGN — left in place deliberately during refactor, not silently removed |
| `describe()`'s value/placeholder fallback is dead (`Element#textContent` is never `null`, only `''`) | `filling/probe-recipe.ts` | LEGACY / ACCIDENTAL DESIGN — documented in its own test |
| `scCenter()` was defined and never called | (removed during the runtime refactor) | Actually fixed — genuinely dead private code, removed with the change logged |
| "Frontier / best-first search" does not exist anywhere in this codebase | `shared/structural-core.ts` | Be accurate if asked — exploration is exhaustive + budget-capped, not prioritized |
| `shared/exploration-policy.ts`'s effect-partition stability mechanism is fully built but never called from the live drive loop | `structural.ts`/`orchestrator.ts` don't call it | Scaffolding, not yet wired in — don't claim large-list bail-out exists in production |
| `shared/draft-success-check.ts` is not called from the main capture/explore/orchestrator pipeline | confirmed via import search | Adjacent, later-phase tooling — don't describe it as part of the live learn pipeline |
| The extension had ZERO automated tests until this session's runtime refactor | `extension/` (pre-refactor state) | Fixed for `runtime/` (169 tests); `learn/orchestrator.ts`, `capture.ts`, `background.ts`, `ui/*.ts` remain untested |
| No CORS middleware in the backend | `backend/src/server.ts` | Works today because every caller is extension-context; would need adding for any web-page caller |
| No authentication/session layer in the backend | entire `backend/` | Appropriate for a local, single-operator tool; a real gap if ever exposed beyond localhost |
| No real database — flat JSON/CSV files, re-read from disk on every request | `backend/src/services/*-store.ts` | Deliberate simplicity; real risk only under concurrent writers or real query needs |
| Self-healing plane is designed (schema-level safety rules exist) but not built | `shared/success-check.ts`'s `classifyRunFailure` is the only implemented piece | Confirmed directly in the project's own `context.md` |
| Async server-search combobox fields can't be reliably dry-run with a fabricated value | Part 13.3 / Part 16 playbook #9 | Known, currently mitigated only by an editable-values UI, not a code fix |
| `learn/orchestrator.ts` (932 lines) and `capture.ts` (518 lines) have not been through the modularization pass `runtime/monitor.ts` just went through | `extension/src/learn/` | Explicitly the NEXT candidate for the same refactor method, per this session's own plan |

---

# Final Validation

This document was written FROM the real source in this repository, not from
assumptions, using the following process:

1. Every fact about `extension/src/runtime/` (Parts 8-13, 14B) comes from
   the author's own direct, complete reading of every file in that folder
   during this session's runtime refactor — cross-checked against the
   `extension/src/runtime/ARCHITECTURE.md` companion document written for
   that same refactor.
2. Every fact about `shared/recipe.ts`, `shared/widget-strategies.ts`,
   `shared/success-check.ts`, `shared/locator-ladder.ts`, `shared/self-schema.ts`,
   `extension/src/background.ts`, `extension/src/content.ts`,
   `extension/src/messaging/dom-bridge.ts`, `runner/src/trusted-input.ts`,
   `extension/manifest.json`, and `backend/src/server.ts` comes from this
   author's own direct file reads, several performed specifically to
   cross-check independent research before writing this document.
3. Every fact about `extension/src/learn/*`, the remaining `shared/*`
   modules, all of `runner/src/*`, all of `backend/src/routes|services/*`,
   and `extension/src/ui/*.ts` + `manifest.json`'s content_script/permission
   details came from four dedicated research passes over the real source,
   each explicitly instructed to quote exact function/type names and real
   code, and to flag rather than assume when a concept (e.g. "best-first
   search," "UnifiedFormModel") might not literally exist — those honesty
   findings are preserved verbatim in Part 21.
4. Every code snippet quoted in this document is either copied directly from
   a file this author read, or reported by a research pass that was
   specifically instructed to copy exact source rather than paraphrase.
5. No function, file, route, npm script, or architectural claim in this
   document describes something that was not found in the actual repository
   at the time of writing (2026-08-08). Where something is intentionally
   general "background knowledge," it is labeled as such rather than
   presented as part of this project.

**What to do if you find a mistake anyway:** open an issue with yourself —
literally, note the discrepancy in `Task.md` per this project's own
convention — and fix this document. A teaching document that's wrong is
worse than no document; treat corrections to CROWN.md with the same
seriousness as a bug fix to the runtime itself.

