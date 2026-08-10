# Session Log — work done in the wrong project directory

**⚠️ Important context first.** This entire session's work was built in
`E:\Flamingo\PC\Flamingo_extension\extension` (a separate, MV3-only,
no-CDP extension prototype), NOT in this project's own
`E:\Flamingo\PC\Flamingo\extension` (the real, git-tracked, CDP-based
extension). That was a mistake — none of this is committed anywhere in
this repo, and none of it has run against this project's actual
`background.ts` / `content/` / `popup/` / `runtime/` code.

This file logs everything that was done, file by file, so it can be
evaluated and ported into `extension/` here deliberately — not blindly
copy-pasted, since the two extensions have different architectures
(this one drives forms via `chrome.debugger` + CDP trusted input; the
other one is pure synthetic-DOM, no CDP, no debugger permission).

Source structure that received all the work below:
`Flamingo_extension/extension/src/{learn,messaging,runtime,ui}/`.
This project's structure is flat: `extension/{content,popup,runtime}/`.

---

## 1. RepeatGroup schema + runtime (fixes "wrong-row-corruption")

**The bug being fixed:** row disambiguation via `getByLabelNth:<label>|<k>`
bakes a document-order index in at learn time, then re-derives "the k-th
match" from the live DOM at replay time with no memory of which physical
row `k` meant. Inserting/deleting/reordering a row silently shifts every
downstream row's locator to the wrong physical row — a confident wrong
answer, not a detectable miss.

- `shared/recipe.ts` — added `repeatFieldSchema`, `addRowTriggerSchema`,
  `repeatGroupSchema`, wired `repeatGroups: z.array(...).default([])`
  onto `recipeSchema`/`draftRecipeSchema` (fully additive — old recipes
  parse to `repeatGroups: []`, zero behavior change).
- `extension/src/runtime/locator/by-label.ts`, `by-role.ts`, `resolve.ts` —
  widened to accept an optional `root?: Document | Element` param,
  defaulting to `activeRoot()`.
- `extension/src/runtime/locator/scoped-resolve.ts` (new) —
  `resolveRowContainers(locator)` (resolves **all** current row matches
  live, every call — never a frozen index), `resolveWithin`,
  `resolveChainWithin`.
- `shared/widget-strategies.ts` — added `RowScope { rowLocator, rowIndex }`
  as an optional field threaded through `StrategyIO`; the content script
  re-resolves the row root from scratch on every call (no cached element
  handle across messages — caching would reintroduce the same staleness
  bug).
- New `fillRepeatGroup()` orchestration: discovers current row count live,
  clicks `addRowTrigger` as needed (polling for render, never blind
  clicks), fills `min(currentRows, recordRows)` rows with `i` re-resolved
  fresh on every field write.
- `extension/src/learn/capture.ts` — `detectRepeatGroups(root)`: anchors
  on `closest('tr')` → `[role="row"]` → `[data-row-index]/[data-row-id]` →
  structural sibling-container fallback. Row-relative locators need no
  `|k` suffix at all (each row supplies its own resolution root).
- Interim hardening also applied to `disambiguateDuplicateLocators`:
  anchor `k` on position among siblings of the nearest structural
  row-ancestor instead of raw global document order (survives
  insertion/deletion elsewhere on the page; does NOT survive a new row
  inserted above row k in the same repeating structure — documented
  limitation in a code comment).
- Full test coverage added for the above (schema round-trip, scoped
  resolvers, capture detection, fill orchestration).

## 2. Safety-critical fixes

- **`<frame>`/`<frameset>` invisible to traversal** —
  `extension/src/runtime/dom/deep-query.ts`'s type guard only checked
  `instanceof HTMLIFrameElement`; widened to also check
  `instanceof HTMLFrameElement` (old-style SAP GUI-for-HTML frames).
- **Same-tab concurrent-learn race** — `background.ts`'s `freshToken(tabId)`
  replaced the cancel token unconditionally on every `START_LEARN` with no
  in-flight check. Added a synchronous `Set<number> runningTabs`
  checked-and-set before any `await`, rejecting a second concurrent
  request (`{ok:false, alreadyRunning:true}`) instead of racing. Same
  pattern applied to `startRun()`/`runFillAndSubmit()`.
- **Navigation-during-probe silently swallowed** — `LearnBridge` calls used
  during mid-exploration probes (`extractControls`, `visibleDialogCount`)
  rejected on a torn-down content script (real navigation), which fell
  into a generic `catch { skip }` meant for "trigger did nothing." Added
  non-throwing `Checked<T>` variants (`{value, navigated}`) so a
  navigation now produces a distinct, reported `aborted` reason instead
  of silent loss of signal.
- **Weak, static, count-only collapse guard** — the abort floor was
  computed once from the original baseline and never adjusted as
  exploration revealed more controls. Replaced with a set-diff against
  the locator set captured immediately before that specific trigger, so
  an abort names the actual missing locators (e.g. `getByLabel:B`
  specifically, not just "control count dropped"). Added a second
  post-revert integrity check: anything still present that wasn't there
  before the probe means the revert didn't undo anything — recorded as a
  non-fatal `irreversible` list surfaced to the operator, not silently
  accepted as a normal reveal.
- **RTL/non-English safety-regex blind spot** — the destructive/submit
  word-lists (`DESTRUCTIVE`/`ACTION`/`SUBMIT_RE`/`SUBMIT_WORD`) were
  English-only, so a non-English "Submit"/"Delete"/"Logout" button matched
  none of them and became eligible for the generic exploration
  button-prober — a hard safety exclusion silently turning into a no-op
  on non-English portals. Added a language-independent structural safety
  layer checked before any word list: native `type="submit"/"reset"`, a
  `<button>` with no explicit type inside a `<form>` (HTML's default is
  submit), and a bottom-of-form/isolated-button-row prominence heuristic
  for JS-intercepted SPA submits with no native type.

## 3. Architecture / messaging hardening

- **`??` vs `||` bug in `by-role.ts`** — accessible-name resolution used
  `element.textContent ?? (element as HTMLInputElement).value ?? ''`,
  which never fell through to `.value` because a void `<input>`'s
  `textContent` is always `''` (falsy but not nullish, so `??` short-
  circuits on it). Fixed to `||`. Also widened `ROLE_SELECTORS.combobox`
  to `'select, input[list], [role="combobox"]'`.
- **Submit-button detection widened** — `input[type="submit"]` and
  `input[type="button"]` weren't recognized as submit controls (their
  visible name is the `value` attribute, not `textContent`, since
  `<input>` is a void element). Added `buttonTextOf(el)` helper reading
  `.value` for `<input>` elements; applied in `formRoot()` and
  `captureFormMeta()`.
- **Non-field input types leaking into fillable fields** — added
  `NON_FIELD_INPUT_TYPES = new Set(['submit','button','reset','image',
  'hidden'])` exclusion in the standard field-control capture loop.
- **Credential-field TOCTOU hardening** — added `isCredentialField(el)`
  (exported), checking both `type==='password'` AND the WHATWG
  `autocomplete` tokens `current-password`/`new-password` (a more robust
  signal than `type` alone), applied to value-capture logic so password
  values are never captured in the clear.
- **PII redaction before backend trace logging** — added `redactValue()`
  in `orchestrator.ts` (exported, tested), applied to `tr.step('dry-run',
  ...)` calls that previously carried raw field values into a backend
  route (`/trace`) that console-logs its payload verbatim.
- **ReDoS defense** — `shared/recipe.ts`'s `confirmationRegex` (a
  user/LLM-suppliable regex string in `successCheckSchema`) got a
  `CATASTROPHIC_BACKTRACKING_SHAPE` pattern check + `.max(200)` length
  cap + `.refine(...)` rejecting nested-quantifier shapes like
  `(x+)+`.
- **Message-sender validation** — added `sender.id !== chrome.runtime.id`
  guard to both `content.ts`'s and `background.ts`'s top-level
  `chrome.runtime.onMessage` listeners (reject messages not actually from
  this extension).
- **CDP Enter-key fix** — `runner/src/trusted-input.ts`'s `pressKey()`
  didn't send a `text` field for Enter, which some listeners require;
  fixed to send `'\r'` for Enter specifically and only include `text` in
  the CDP params when set (`type: text ? 'keyDown' : 'rawKeyDown'`,
  matching Playwright's own convention).
- **Native radio-group clustering** — HTML's real grouping mechanism is a
  shared `name` attribute, not `role=radiogroup` (which the existing
  tile/button-group clustering explicitly excluded `<label>`/`<input>`
  from). Added a dedicated pass: group `input[type=radio]` by `name`
  (≥2 required), derive the group's own label via
  `proximityLabel(radios[0].closest('label') ?? radios[0]) ||
  proximityLabel(container) || sectionOf(container) || 'options'`
  (the label is a sibling of the *first option's own wrapper*, not of the
  outer common-ancestor container — this was a bug caught during
  testing and fixed).
- **Native datalist support** — `optionsOf()` now reads `<input list>`,
  looks up the `<datalist>` by id, and extracts `<option value>` texts as
  the field's known options.
- **Native radio support extended to segmented-control widget strategy**
  (`extension/src/runtime/widgets/segmented/option-match.ts`) — added
  `isRadioInput`, `radioLabelText`, and a dedicated radio branch in
  `scText`/`scOptionCandidates`/`scIsActive` so native `<input
  type=radio>` groups are drivable the same way as ARIA-role segmented
  controls.
- **F3/G3 redundant exploration merge (intended, partially built)** —
  `exploreReveals` (F3) and `exploreStructural` (G3) independently
  re-probed the same candidates; added a `skip` option to
  `exploreStructural` (interaction-key set) so candidates F3 already
  drove aren't redundantly re-driven by G3 in the same learn run.

## 4. Cross-origin iframe discovery (scoped, capture-only — built without live evidence, per explicit instruction to proceed without a live SAP target)

- `extension/manifest.json` — `all_frames: true` on the content script,
  `host_permissions: ["http://*/*","https://*/*"]`.
- `extension/src/content.ts` — every frame announces itself on load
  (`FRAME_ANNOUNCE` message with `url`/`isTop`); top-frame-only guard for
  the existing `resumeIfMidRun()` call.
- `extension/src/messaging/frame-registry.ts` (new) — per-tab
  `Map<frameId, {url, isTop}>` registry; `crossOriginFrames(tabId)`
  returns every non-top frame whose origin differs from the top frame's;
  `sendToFrame(tabId, frameId, message)` targets one specific frame via
  `chrome.tabs.sendMessage(tabId, message, {frameId})`.
- `extension/src/messaging/learn-bridge.ts` — added
  `crossOriginFrames()`, `extractControlsInFrame(frameId)`,
  `discoverTriggersInFrame(frameId)` (all best-effort/non-rejecting — a
  torn-down frame mid-exploration is a normal event, not a hard failure).
- `extension/src/learn/orchestrator.ts` — new capture step: after the
  repeat-groups step, walks every cross-origin frame and records any
  accessible-name'd fields found inside them as `crossOriginFields` on
  `LearnOutcome` (reported to the operator as "visible but not yet
  fillable" — this is discovery-only, NOT wired into replay-time fill).
- Deliberately scoped **conservatively**: this does not attempt
  replay-time frame-routing, because `docs/design/sapcapture.md` (in the
  other project) gates that on running a `sap-recon` reconnaissance pass
  against a live SAP target first, which was never done. Full replay
  support for cross-origin frames remains blocked on that evidence.

## 5. Popup UI bug (found while troubleshooting "can't see Teach a new form")

- `extension/popup.html` — the popup's `html`/`body` had no `overflow-y`
  or `max-height` set. Chrome extension popups are capped at ~600px with
  **no automatic scrollbar**, so the "Design-time" section (containing
  the "Teach a new form" button) was silently clipped off-screen with no
  visual indication anything was cut off. Fixed by adding
  `max-height: 600px; overflow-y: auto;` to both `html` and `body`.
- This fix was applied to `Flamingo_extension`'s `popup.html` — **this
  project's own `extension/popup/` has not been checked for the same
  bug** and should be, since it's a plausible universal MV3 popup
  pitfall, not specific to the other codebase.

## 6. Standards audit that produced most of §2/§3

A 5-agent research pass was run against official docs (MV3 extension
docs, WAI-ARIA APG, WHATWG HTML Living Standard, Chrome DevTools
Protocol, OWASP Top 10), independently re-verified by hand (one agent's
claims about nonexistent file paths were caught and discarded), and
produced the 14 fixes listed in §2/§3 above, plus deliberately-deferred
items never built: date/month/week value-format normalization, native
`checkValidity()` constraint validation, service-worker-restart survival
for the `runningTabs` guard, CDP `typeText`'s missing `code` field.

## 7. Not done / explicitly out of scope this session

- No SAP `sap-recon` reconnaissance was ever run against a live target —
  the cross-origin-frame work (§4) is discovery-only as a direct
  consequence.
- Full replay-time frame-aware fill routing.
- Everything in the other project's `docs/design/sapcapture.md` roadmap
  beyond discovery.
- This project's actual `extension/` (CDP/`chrome.debugger`-based) was
  **not touched at all** during this session — that is the point of this
  log.

---

## Next step

Decide, file by file, what from §1–§5 actually needs porting into this
project's `extension/{content,popup,runtime}/`, keeping in mind the
architectural difference: this project's fill strategies go through
`chrome.debugger` + CDP trusted input (`extension/trusted-input.ts`), not
synthetic DOM events — so `RowScope`/`fillRepeatGroup` (§1) and the
widget-strategy changes (§3) need re-deriving against **this** project's
`shared/widget-strategies.ts` and CDP call sites, not copy-pasted from
the other codebase's synthetic-input version.
