# Voltus Freight RPA — everything we've covered

A working reference for this project: what we're building, why it's built this
way, every term explained, and every decision recorded.

Written to be re-read. If something here isn't clear, that's a gap worth
raising.

---

## Contents

1. [What we're building](#1-what-were-building)
2. [The single most important idea](#2-the-single-most-important-idea)
3. [The three parts of the system](#3-the-three-parts-of-the-system)
4. [The five rules the design obeys](#4-the-five-rules-the-design-obeys)
5. [The hardest problem: no practice environment](#5-the-hardest-problem-no-practice-environment)
6. [How a program controls a browser](#6-how-a-program-controls-a-browser)
7. [Terms explained](#7-terms-explained)
8. [What we have built](#8-what-we-have-built)
9. [How the pieces talk to each other](#9-how-the-pieces-talk-to-each-other)
10. [Patterns worth remembering](#10-patterns-worth-remembering)
11. [Decisions that are ours, not the document's](#11-decisions-that-are-ours-not-the-documents)
12. [Known gaps](#12-known-gaps)
13. [How to run everything](#13-how-to-run-everything)
14. [Build order and progress](#14-build-order-and-progress)
15. [Lessons about how we work](#15-lessons-about-how-we-work)

---

## 1. What we're building

Voltus books air cargo through partner portals — CALOGI and Danata today,
others later. These companies provide no computer-to-computer connection, so
the only way in is the website a human uses.

Today someone on the team:

1. Opens CALOGI in a browser and logs in
2. Types the shipment details into a form
3. Clicks Submit
4. Waits for a confirmation number
5. Copies that number back into Voltus's system

We're building a tool that does steps 2–5.

The critical detail: **it runs inside the operator's own browser, while they
are already logged in.** We are not building a robot that logs in by itself on
a server — that approach fails against sites requiring a code sent to a phone,
and against sites that actively detect automated browsers.

*Design doc §1.*

---

## 2. The single most important idea

If you remember one thing, make it this.

### The wrong way

Write a program that knows CALOGI:

> *Type the waybill into the box labelled "Master Air Waybill". Type the weight
> into "Gross Weight". Click the button called "Book".*

That works. Then Danata arrives — a different site with different labels — so
you write a second program. Then a third. **Ten portals means ten programs**,
all breaking separately, all needing maintenance.

### The right way

Write **one** program that knows nothing about any portal:

> *Read a list of instructions. For each one, find the thing it describes and
> put the value there.*

All the portal-specific knowledge lives in a **data file**, one per portal.
That file is called a **recipe**.

**Adding a portal means adding a file, not changing the program.**

The document calls the recipe *"the single most important artifact"* and says
everything else is *"machinery around producing and executing this file"* (§3).

### How we'll know we got it right

**Onboarding Danata should require zero code changes.** New recipe, new test
data, new runbook — but not one line of program changed.

If Danata forces a code change, the recipe format is wrong and we fix it then.

---

## 3. The three parts of the system

*Design doc §2.*

| Part | How often it runs | Uses AI? |
|---|---|---|
| **The learner** (design-time agent, §4) | Once per portal | Yes — heavily |
| **The filler** (run-time monitor, §5) | Every booking | **No** |
| **The fixer** (self-healing, §6) | Only on failure | Yes — narrowly |

### The learner — §4

Runs once per portal, when setting it up. A developer logs into the real
portal; the learner looks at the page and works out which field is which, using
Claude. It writes the recipe.

Then **a human checks its work** before that recipe is used for real. The
learner fills the form so the developer can see it — and stops before
submitting.

Allowed to be slow and expensive. It runs rarely, always supervised.

### The filler — §5

Runs on every booking. Opens the recipe, follows the instructions, fills the
form, presses Submit, reads back the confirmation number.

**No AI at all.** Plain code following a file. Deliberate: AI is slow, costs
money per use, and can give a different answer each time. For something running
hundreds of times a day and taking binding commercial actions, you want fast,
cheap, and identical every time.

Its second job is harder than the filling: deciding whether the booking
actually worked.

### The fixer — §6

Runs only when something breaks. CALOGI redesigns their page, a field moves,
the recipe no longer matches. The fixer shows Claude the current page and the
broken instruction and asks what it corresponds to now. Claude answers, with a
confidence score.

**The fix is never applied permanently on its own.** It goes to a queue for a
human to approve, like a code review.

---

## 4. The five rules the design obeys

*Design doc §1.1.*

**1. Claude decides, code acts.** The AI produces plans and diagnoses problems.
Ordinary code performs every click and keystroke. The AI is never the thing
pressing the button.

**2. Normal runs use no AI.** A working recipe runs with zero AI calls. AI
appears only when something has broken.

**3. Fixes are proposed, never applied silently.** A human ratifies every
change to a recipe.

**4. Success must be proven, not assumed.** It is *not* enough that nothing
crashed. A portal can accept a booking and still show an error banner. It can
quietly drop a field. It can show a confirmation in an unexpected format.

So we require positive proof: a confirmation number was found, in the right
place, in the right format, alongside the expected wording, with no known error
messages present. **All four.** Anything less is a failure and goes to a human
— even if no code threw an error.

**5. Some actions can be safely repeated; others cannot.** Typing a waybill
number twice is harmless. Clicking Submit twice may book the shipment **twice**
— real money, and someone has to phone the airline.

So every instruction is tagged with whether repeating it is safe. Anything
unsafe is never retried and never auto-fixed.

---

## 5. The hardest problem: no practice environment

*Design doc §7 — the longest section, and worth understanding properly.*

Normally when integrating with another company's system, they give you a test
environment. **CALOGI and Danata don't have one.** No test mode, no sandbox.
Every booking is real and binding.

So confidence is built in four layers, and only the last touches reality.

### Layer 1 — recordings *(§7.1)*

Visit the real portal once, record what its pages look like, then replay those
recordings from disk. Free, instant, safe, runs on every code change. Tests
roughly 90% of the system.

Also record **broken** pages — an error banner, a moved field — so we can test
our error handling and the fixer without ever causing a real error.

### Layer 2 — a fake portal we build ourselves *(§7.2)*

A small website of our own imitating CALOGI's form. Same labels, same submit
button, made-up confirmation numbers. Because we own it, we can click Submit
for real with no commercial consequence.

This is also where we deliberately break things — rename a field, move the
button — to prove the fallbacks and the fixer work, and that a broken Submit
button makes the system **stop** rather than try to fix itself.

**This is what we've built so far.**

### Layer 3 — practice on the real portal, no submitting *(§7.3)*

Against the actual live CALOGI, do everything except click Submit.

> *"This is the single most valuable safety control in the whole system,
> because it validates the one thing the offline layers can't: that our
> locators match today's real portal."*

Run on a schedule, so a change at CALOGI produces an **alert** rather than a
broken booking.

### Layer 4 — real bookings, heavily guarded *(§7.4)*

The only layer that submits for real. Deliberately thin: a human approves each
submission at first, start with the cheapest and most reversible shipment
types, limit bookings per minute, and provide one button that stops everything.

### The undo requirement

Because there's no sandbox, our only safety net is the portal's own cancel
process. Before any portal goes live we write down exactly how to undo a
booking there — the steps, the time limit, who to phone. The document treats
*"how do we undo this"* as a required deliverable.

---

## 6. How a program controls a browser

A program has no hands or mouse. Three possible approaches; the document
rejects two.

### Rejected — pretend to be a browser

Send the messages a browser would send, without a browser. Called **scraping**.

Fails twice: it can't get through a login that needs a code sent to a phone,
and portals actively detect and block it.

### Rejected — run a robot browser

Launch a real browser controlled entirely by code, invisible on screen —
**headless**. Same two problems: still logged out, and headless browsers are
easier to detect, not harder.

> §1 · *"rather than fighting bot-detection with headless scraping"*

### Chosen — use the browser a human is already using

Let the operator log in normally — password, phone code, whatever it takes.
Then attach to **that already-logged-in browser**.

No login problem: a person already logged in, and we inherit it. No detection
problem: it *is* a real browser being used by a real person. Nothing is faked,
so there's nothing to detect.

### Two ways to attach — and why both exist

*Design doc §9.*

**CDP (§9.2)** — Chrome has a remote-control feature, the same channel the F12
developer tools use. Start Chrome with a special setting and other programs can
drive it.

**A browser extension (§9.1)** — an add-on installed inside Chrome. Being
inside already, it needs no remote-control channel.

Why not just pick one?

> §6.4 · *"**Security — the debug port is a footgun.** An open
> `--remote-debugging-port` lets **ANY local process** drive the browser."*

Switching on remote control switches it on for **everything on that computer**,
not just us. Acceptable on a developer's laptop, deliberately, closed when
done. **Not** acceptable on an operator's machine logged into a system that
books real freight.

| | CDP runner (§9.2) | Extension (§9.1) |
|---|---|---|
| Who | Developers | Operators |
| Setup | Launch Chrome specially, every time | Install once |
| Needs the dangerous setting | **Yes** | **No** |
| For | Learning portals, scheduled practice, audits | Everyday booking |

**We are building the extension.** The CDP runner comes later, for the learner
and the scheduled practice runs.

---

## 7. Terms explained

**JSON** — a way of writing structured information as text. `{ }` groups named
things, `[ ]` makes a list, quotes mark text. A data format, not a programming
language — it holds information but can't do anything. **JSON files cannot
contain comments.**

**ESM / import modules** — the modern way JavaScript pulls in code from
elsewhere: `import express from 'express'`. The older style was
`require('express')`. Switched on by `"type": "module"` in `package.json`.

**Express** — a small library for writing a web server in JavaScript. Instead
of handling raw network connections you write "when someone asks for this
address, send them this."

**Web server** — a program that waits for a browser to ask for a page and sends
one back.

**localhost** — a special address meaning *this computer*. `http://localhost:3000`
never leaves your machine and nobody else can reach it.

**Port** — the number after the colon. One computer runs several servers at
once; each picks a number. Ours: mock on 3000, backend on 4000.

**HTML** — the language web pages are written in. Describes structure: this is
a heading, this is a text box, this is a button.

**Endpoint** — one specific question a server knows how to answer, identified
by its address. `/recipes/calogi` is an endpoint.

**GET and POST** — two ways of asking. `GET` means "give me this page." `POST`
means "here is some data." That's how one address can serve both the form and
its submission.

**Manifest V3** — the current format for Chrome extensions. V2 is retired.

**Content script** — the part of an extension injected into a web page. The
only part that can touch the page. Deliberately limited, because it runs inside
a page belonging to someone else.

**Background script / service worker** — the part of an extension that runs for
the extension rather than for any page. Cannot touch pages. **Chrome starts it
when needed and shuts it down when idle** — it does not run continuously.

**Popup** — the small window shown when the extension's toolbar icon is
clicked. The operator's control panel.

**`host_permissions` vs `permissions`** — different things. `host_permissions`
is *which websites we may touch*. `permissions` is *which Chrome features we
may use* (storage, tabs). Neither grants the other.

**Locator** — a description of how to find something on a page.
`getByLabel:Master Air Waybill` means "the box whose visible label reads Master
Air Waybill."

**Idempotent** — safe to repeat. Typing a value into a box is idempotent;
clicking Submit is not.

**Dry run** — fill the form and stop before submitting. Design doc §7.3.

**Git** — records every version of every file. A **commit** is a permanent
snapshot with a message saying why. A **diff** shows exactly what changed
between versions. `.gitignore` lists files to leave out.

**`node_modules`** — where downloaded libraries live. Never edited by hand,
never committed; recreated by `npm install`. Which is why `package.json`
matters — it records what to install.

---

## 8. What we have built

```
Fresh/
├── recipes/
│   └── calogi.json          the recipe — 12 steps
├── mock/                    fake CALOGI            (port 3000)
│   ├── package.json
│   └── server.js
├── backend/                 our own system         (port 4000)
│   ├── package.json
│   └── server.js
└── extension/               ships to operators
    ├── manifest.json
    ├── popup.html
    ├── popup.js
    ├── background.js
    └── content.js
```

Each component has **its own `package.json` and `node_modules`** — deliberately
separate, so the backend and the mock share nothing.

### `recipes/calogi.json` — §3

Six parts:

| Part | Contains |
|---|---|
| Identity | `portalId`, `version`, `createdBy`, `createdAt` |
| Where to go | `entryUrl`, `readySelector` |
| `steps` | one entry per field on the form |
| `submit` | how to find and press the submit button |
| `successCheck` | how to prove the booking worked |
| `healingPolicy` | what the fixer may do on its own |

Each step:

```json
{
  "id": "mawb",
  "bindsTo": "masterAirWaybill",
  "locator": {
    "primary": "getByLabel:Master Air Waybill",
    "fallbacks": ["#mawb", "input[name='awb']"]
  },
  "action": "fill",
  "idempotent": true,
  "required": true
}
```

- **`id`** — a short name, so alerts say *"the mawb step failed"* rather than
  *"step 7 failed"*
- **`bindsTo`** — points into *your* shipment records. The recipe never
  contains an actual waybill number; that would make it a recipe for one
  booking rather than for booking anything.
- **`locator`** — how to find the box, with backups tried in order
- **`action`** — `fill` | `select` | `check` | `click`
- **`idempotent`** — safe to repeat?
- **`required`** — must it succeed? A required step that fails halts the run;
  an optional one is noted and skipped.

### Why the fallback chain matters — §3.2

The **first choice is always the human-visible label**. If CALOGI rebuilds
their site, an internal name like `#mawb` might become `#field_a7f3`, while the
label a human reads stays "Master Air Waybill".

Internal names are kept as backups, because occasionally the reverse happens.

> §3.2 · *"This alone absorbs the majority of trivial drift without any AI
> call."*

And the useful side effect: **we record which entry worked.** A field suddenly
found by backup #2 instead of the primary means nothing has broken *yet* — but
the portal has changed. Early warning, days before it becomes a failure.

### `mock/server.js` — §7.2

A fake CALOGI. Twelve standard IATA air waybill fields — shipper, consignee,
airports, pieces, gross and chargeable weight, nature of goods, declared value,
dangerous goods.

> **These are real air waybill fields, but not CALOGI's actual form.** Nobody
> knows CALOGI's real labels without logging in and looking — which is what §4
> exists to do.

**The mock is scaffolding.** In production it doesn't exist; real CALOGI
replaces it.

### `backend/server.js` — §9.3

Our own system. Not a fake anything.

The document lists four responsibilities:

1. Holds the Anthropic key; `map-fields` and `diagnose-heal` endpoints
2. Owns the recipe store and the approval queue
3. Writes confirmations to the shipments DB; keeps the heal audit log
4. Enforces rate limits and the global kill switch

**We have built part of #2 and a stand-in for #3.** Three endpoints:

| Endpoint | Returns |
|---|---|
| `GET /recipes/:portalId` | the recipe for that portal |
| `GET /records` | the shipments waiting to be booked |
| `GET /records/:recordId` | one shipment's full details |

### Why a backend has to exist

**Somewhere safe for the Anthropic key.** An extension is just files on the
user's computer — anyone who installs it can read every line. There is no way
to hide a key inside one.

> §9.1 · *"The Anthropic API key lives on the backend, **never in the
> extension**."*

**One place that holds the truth about recipes.** If every operator's extension
carried its own copy they would drift apart, and people would book with
different versions without knowing.

**Somewhere to enforce the controls.** Rate limits, and the kill switch that
stops all automation everywhere. A kill switch that individual machines can
ignore isn't a kill switch.

### `extension/` — §9.1

| File | Job |
|---|---|
| `manifest.json` | The extension's identity card. Name, permitted sites, which file is which part. |
| `popup.html` / `popup.js` | The operator's control panel. Pick a shipment, choose the mode, press go. |
| `background.js` | Orchestrates. The only part that talks to our backend. Cannot touch pages. |
| `content.js` | The only part that touches the page. Fills the form, reads the confirmation. |

Why split? The content script lives inside a page **CALOGI controls**. Keeping
our system's access out of that environment means the piece in untrusted
territory holds nothing worth stealing.

A rough analogy: the content script is a worker allowed onto the factory floor
but not allowed to phone head office. The background script sits in the office,
can phone head office, but never goes onto the floor.

---

## 9. How the pieces talk to each other

The parts of an extension are separate programs. They cannot call each other's
functions — they **pass messages**.

### One complete run

```
1.  Operator presses "Fill form" in the popup
       ↓
2.  popup → background:  START_RUN
       { tabId, portalId: 'calogi', recordId: 'SHP-1001', dryRun: true }
       ↓
3.  background → backend:  GET /recipes/calogi
4.  background → backend:  GET /records/SHP-1001
       ↓
5.  background writes down: "run active on this tab, phase = filling"
       ↓
6.  background → content:  RUN { recipe, record, dryRun }
       ↓
7.  content checks the form is really here (readySelector)
8.  content walks the 12 steps, filling each
9.  DRY RUN → stop and report.   NOT DRY → press Submit once, report "submitted"
       ↓
10. background updates: "phase = submitted"
       ↓
11. the page navigates. content.js is re-injected on the new page.
       ↓
12. content asks: "is a run active here?"  → yes, phase = submitted
       ↓
13. content verifies the confirmation against the recipe
14. content → background: RUN_FINISHED. State cleared.
```

### Why the state is written down rather than remembered

Steps 11–14 are the reason.

Between pressing Submit and the confirmation page loading, **nothing is
happening in the extension**. Chrome may well decide the background worker is
idle and **shut it down**.

If the plan were in memory it would be gone — and that is the worst possible
moment to lose track. A submit has fired. Something may be booked. We don't
know whether it worked or what the number is.

So it goes in `chrome.storage.session`, which survives the worker being stopped
and restarted. **Write down what you're doing, before you do it.**

---

## 10. Patterns worth remembering

### `return true` in a message listener

```js
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  doSomethingSlow().then((result) => sendResponse(result));
  return true;   // ← without this, the reply is lost
});
```

Chrome assumes you're done replying when the function ends, and closes the
channel. We're not done — a network request finishes later. `return true` keeps
it open.

Get this wrong and the reply vanishes with no error anywhere.

### Setting a value isn't enough — announce it

```js
element.value = value;
element.dispatchEvent(new Event('input',  { bubbles: true }));
element.dispatchEvent(new Event('change', { bubbles: true }));
```

Pages built with React, Angular or Vue don't watch the box — they wait for
**events** that fire when a human types. Set the value from code and no event
fires, so the framework never notices. The value appears on screen but the
application still thinks the field is empty.

Result: the exact failure §5.2 warns about — *"it can silently drop a field."*

### Read back what you wrote

```js
element.value = value;

if (element.value !== String(value)) {
  // the dropdown rejected it — silently
}
```

A dropdown can only hold one of its listed options. Give it something else and
the browser **silently refuses**. Without a read-back check you'd carry on and
submit a booking with no departure airport.

**Don't assume the page accepted what you gave it.** Same principle as §5.2's
"success must be proven" — one level down.

### Set to a value, don't toggle

```js
element.checked = Boolean(value);     // ✅ same result every run
element.checked = !element.checked;   // ❌ opposite result on the second run
```

Toggling breaks the `idempotent: true` promise.

### Never trust input used to build a file path

```js
const VALID_PORTAL_ID = /^[a-z0-9-]+$/;

if (!VALID_PORTAL_ID.test(portalId)) {
  return res.status(400).json({ error: 'Invalid portalId' });
}
```

Without this, asking for `/recipes/../../etc/passwd` would make the server read
the system password file and send it back. Called **path traversal**.

### Distinguish "not found" from "broken"

```js
if (error.code === 'ENOENT') return res.status(404);   // expected
return res.status(500);                                 // something is wrong
```

"You asked for something that isn't there" and "something is broken here" need
different responses. The first is normal; the second should wake someone up.

### Anchored patterns

```
^[A-Z]{3}-\d{6,}$
```

| Piece | Means |
|---|---|
| `^` | start of the text |
| `[A-Z]{3}` | exactly three capitals |
| `-` | a dash |
| `\d{6,}` | six or more digits |
| `$` | end of the text |

The `^` and `$` matter. Without them the pattern could match a tracking number
or a phone number elsewhere on the page, and we'd report success carrying a
value that isn't the confirmation.

---

## 11. Decisions that are ours, not the document's

The document is the authority. Everything below is a judgement we made where it
was silent — recorded so it can be revisited.

| # | Decision | Why | Where |
|---|---|---|---|
| 1 | Separate `package.json` per component | Requested: the backend must not share with the mock | `mock/`, `backend/` |
| 2 | Ports 3000 (mock) and 4000 (backend) | Two servers can't share a port | both |
| 3 | Input validation on `portalId` | Path traversal is a real hole with a one-line fix | `backend/server.js` |
| 4 | `GET /records` list endpoint | The shipment picker needs something to list | `backend/server.js` |
| 5 | Two sample shipments | Makes the picker meaningful; one is dangerous goods | `backend/server.js` |
| 6 | Fire `input`/`change` events after filling | Real portals may use a framework that ignores plain value-setting | `content.js` |
| 7 | Read back after `select` | A dropdown silently rejects unlisted values | `content.js` |
| 8 | **Run state in `chrome.storage.session`** | Service workers get shut down mid-booking | `background.js` |
| 9 | Button turns orange, reads "Fill and SUBMIT" | The two modes have very different consequences | `popup.js` |
| 10 | Host→portal map in the popup | A shortcut — should come from the recipes' `entryUrl` | `popup.js` |
| 11 | `resumeIfMidRun()` | Someone must verify the confirmation page after navigation | `content.js` |
| 12 | Banner across the top of the page | The outcome should be visible without opening a console | `content.js` |

**Number 8 is the significant one.** It's a real architecture decision the
document never discusses, and there were alternatives.

**Number 10 is a known shortcut**, worth fixing when we add a second portal.

---

## 12. Known gaps

Things the document requires that we have not built. Recorded so they are
visible rather than forgotten.

| Gap | Section | Consequence |
|---|---|---|
| **The login gate** | §9.1 | Runs are not attributable to a named person. Acceptable against our own mock; **not acceptable against real CALOGI.** |
| **The learner** | §4 | Recipes are written by hand. The real CALOGI recipe needs someone to log in and look. |
| **The fixer** | §6 | When a locator breaks we halt. Nothing repairs it. |
| **Error markers** | §5.2 | The fourth success condition — *"no known error markers are present"* — cannot be implemented: §3.1 defines no field to hold them. **The recipe schema needs a change.** |
| **Recorded fixtures** | §7.1 | Layer 1 doesn't exist. We test against Layer 2 only. |
| **Mutation testing** | §7.2 | We have not yet proved a broken submit button *halts* rather than heals. |
| **Kill switch, rate limits** | §9.3 | Must exist before anything touches a real portal. |
| **Approval queue** | §9.4 | Needed before the fixer can propose anything. |
| **Cancel/amend runbook** | §7.4 | Required before go-live. Our only undo. |
| **ToS review** | §10.2 | Is automation permitted on CALOGI? Unanswered. |

### Also unresolved

**An inconsistency in the document.** §3.1 lists the valid actions as
`fill|select|check|click`, but the same example's `autoHealActions` is
`["fill", "select", "read"]`. **`read` is not one of the four**, and `check` —
which is — isn't listed. Copied verbatim rather than silently corrected.

**Two operators, one shipment.** Nothing stops two people booking the same
shipment simultaneously. The document doesn't consider it — its double-booking
concern in §10.2 is about the fixer re-firing Submit. Depends on how shipments
are assigned to operators, which is a question about the operation rather than
the software. Only matters once real bookings are possible.

**Repository privacy.** Fixtures recorded at §7.1 will contain customer names,
addresses, shipment details and session tokens from a live logged-in session.
Those must not go into a public repository.

---

## 13. How to run everything

Three things run at once.

**Terminal 1 — the fake portal**
```bash
cd /home/user-01/Stark/RPA/us/Fresh/mock
npm start                      # http://localhost:3000/booking/air
```

**Terminal 2 — the backend**
```bash
cd /home/user-01/Stark/RPA/us/Fresh/backend
npm start                      # http://localhost:4000
```

**Chrome — the extension**
1. `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. **Load unpacked** → select `Fresh/extension`
4. Pin the icon so it's visible in the toolbar

**Then**
1. Visit `http://localhost:3000/booking/air` — nothing happens, by design
2. Click the Voltus icon
3. Pick a shipment, leave **Dry run** ticked
4. Press **Fill form**

### Where to look when something's wrong

| Console | Shows |
|---|---|
| **Page console** — `F12` on the portal page | `content.js` messages |
| **Background console** — `chrome://extensions` → "service worker" link | `background.js` messages |
| **Popup console** — right-click the popup → Inspect | `popup.js` messages |

Three separate consoles. Looking in the wrong one is a common way to waste
twenty minutes.

**After changing extension files, reload the extension** at
`chrome://extensions`. Chrome does not pick up changes on its own. If the
manifest changed, Remove and Load unpacked again.

---

## 14. Build order and progress

The rule: **nothing can submit a real booking until the machinery that makes
that safe exists.**

| Step | What | Status |
|---|---|---|
| 1 | The recipe — agree the format | ✅ done |
| 2 | The fake portal (Layer 2) | ✅ done |
| 3 | The backend — serve recipes and shipment data | ✅ done |
| 4 | The extension — find a field | ✅ done |
| 5 | Read the recipe instead of hard-coding | ✅ done |
| 6 | Fill the form, submit, verify the confirmation | ✅ done |
| 7 | Operator popup — nothing runs on its own | ✅ done |
| 8 | Mutation testing — deliberately break the mock | ⬜ next |
| 9 | The learner (§4) | ⬜ |
| 10 | The fixer + approval queue (§6) | ⬜ |
| 11 | Login gate, kill switch, rate limits | ⬜ |
| 12 | Real CALOGI, dry-run only (Layer 3) | ⬜ |
| 13 | Guarded production (Layer 4) | ⬜ |

**Nothing before step 13 can book anything for real.**

---

## 15. Lessons about how we work

**Commit after every step.** We went five steps on a single commit, then wanted
to undo one step and couldn't — git could only take us back to the beginning.
A checkpoint you didn't create isn't there when you need it.

From now on: one commit per step, with a message saying what it did. That also
makes every step reviewable as a diff — which is exactly what §6.3 needs when
the fixer starts proposing changes:

> *"The heal opens a pull request... the diff lands in version control like any
> other change."*

**Flag anything the document doesn't say.** The document is the authority. Where
it's silent we make a judgement, and that judgement gets recorded — see
section 11 — so it can be revisited rather than mistaken for a requirement.

**Explain before building, not after.** Concept → why → how it fits →
questions → *then* code → then every line. Building first and explaining
afterwards means inheriting decisions rather than making them.

**Deadlines don't change the process; they change the scope.** If something has
to be cut, cut it explicitly and agree what's being cut — don't cut it quietly.
