# Commands

Everything you need to run the Voltus Freight RPA yourself. Paths are relative to
the project root: `/home/user-01/Stark/RPA/us/Fresh`.

Concepts:
- **portalId** = folder under `portals/` (e.g. `automation-voltusfreight-net`)
- **formId**  = the form's name (e.g. `enquiry`, `suspect`) → its files live in
  `portals/<portalId>/{fixtures,drafts,recipes}/<formId>.*`
- **csvFile** = a file in `portals/<portalId>/data/` (e.g. `Enquiry_Master.csv`).
  Optional when `data/` has ONE csv; required to pick among several.

---

## 0. Prerequisites (per session)

### a) Launch the dedicated debug Chrome (separate profile — safe)
```bash
google-chrome --remote-debugging-port=9222 --user-data-dir="$HOME/chrome-automation"
```
Then in that Chrome: **log in** to the portal and **open the form** you want
(e.g. the Enquiry form, or click into New Suspect so the modal is showing).

### b) Start the backend (only needed for `learn`, which calls the AI)
```bash
cd /home/user-01/Stark/RPA/us/Fresh/backend && npm start
```
Health check (in another terminal):
```bash
curl -s localhost:4000/ai/ping        # expect {"ok":true,...,"reply":"connected."}
```

---

## 1. LEARN a form  (capture the form + draft a recipe)
Needs: backend running + the form open in the debug Chrome.
```bash
cd /home/user-01/Stark/RPA/us/Fresh/runner
npm run learn -- <portalId> <formId> [csvFile]
```
Examples:
```bash
npm run learn -- automation-voltusfreight-net enquiry Enquiry_Master.csv
npm run learn -- automation-voltusfreight-net suspect newsuspects.csv
```
→ writes `portals/<portalId>/fixtures/<formId>.aria.txt` and
  `portals/<portalId>/drafts/<formId>.json`. Nothing is submitted.

## 2. DRY-RUN a form  (fill the form + verify — NEVER submits)
Needs: the form open in the debug Chrome. Backend NOT required.
```bash
cd /home/user-01/Stark/RPA/us/Fresh/runner
npm run dryrun -- <portalId> <formId> [csvFile]
```
Examples:
```bash
npm run dryrun -- automation-voltusfreight-net enquiry Enquiry_Master.csv
npm run dryrun -- automation-voltusfreight-net suspect newsuspects.csv
```
Reads the draft, fills the form, stops before Submit, and prints a persistence
check (what actually held after the form settled).

## 3. INSPECT the DOM  (diagnostic — read-only, changes nothing)
Needs: the form open.
```bash
cd /home/user-01/Stark/RPA/us/Fresh/runner
npm run inspect
```

---

## 4. Add a NEW portal / NEW form
```bash
mkdir -p portals/<portalId>/data
cp /path/to/your.csv portals/<portalId>/data/          # keep the original name
# then, with the form open in Chrome:
cd runner && npm run learn -- <portalId> <formId>       # csvFile optional if one csv
npm run dryrun -- <portalId> <formId>
```

---

## 5. Checks & tests (per package)
```bash
# type-check
(cd shared    && npm run check)
(cd backend   && npm run check)
(cd extension && npm run check)
(cd runner    && npm run check)

# unit tests
(cd shared && npx vitest run)     # recipe contract tests
(cd runner && npx vitest run)     # normalize + csv tests

# validate the sample recipe against the schema
(cd shared && npx tsx verify.ts)
```

## 6. Build the extension bundle (after editing extension/monitor.ts)
The dry-run injects this bundle, so rebuild it whenever the monitor changes.
```bash
cd /home/user-01/Stark/RPA/us/Fresh/extension && npm run build
```

## 7. Mock portal (offline testing, optional)
```bash
cd /home/user-01/Stark/RPA/us/Fresh/mock && node server.js
```

---

## Quick reference

| Goal | Command (from `runner/`) |
|---|---|
| Learn a form | `npm run learn -- <portalId> <formId> [csvFile]` |
| Dry-run a form | `npm run dryrun -- <portalId> <formId> [csvFile]` |
| Inspect DOM | `npm run inspect` |
| Type-check | `npm run check` |
| Unit tests | `npx vitest run` |

**Safety:** `dryrun` fills but NEVER clicks Submit. `learn` never submits. The
debug Chrome uses a dedicated profile (`$HOME/chrome-automation`), not your normal one.
