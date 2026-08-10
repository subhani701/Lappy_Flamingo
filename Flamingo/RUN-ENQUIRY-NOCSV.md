# Capture the Enquiry form with NO spreadsheet (AI fills the values)

Goal: learn the **New Enquiry** form without a data file. The AI proposes one realistic value per
field; the tool writes them to a file you can edit; you dry-run it (fills the form, never submits),
then approve to save recipe **v1**. Three terminals. Nothing is ever submitted.

Big picture: **you log in → the tool reads the form → the AI invents test values → the tool fills
the form so you can watch → you approve.** No password is ever typed by the tool; no Submit is ever
clicked.

---

## Terminal 1 — the special Chrome (you log in here)
```bash
google-chrome --remote-debugging-port=9222 --user-data-dir="$HOME/chrome-automation"
```
In that window: log into Voltus by hand, open the **New Enquiry** form, leave it visible.

---

## Terminal 2 — the backend (the AI lives here, port 4100)
The AI is REQUIRED for this mode (it invents the values), so the backend must be up.
```bash
fuser -k 4000/tcp 4100/tcp 2>/dev/null    # stop any old backend
cd /home/user-01/Stark/RPA/us/Fresh/backend
npm start
```
Confirm in a third terminal:
```bash
curl -s http://localhost:4100/healthz     # expect: {"ok":true}
```

---

## Terminal 3 — capture (NO csv — note there is no filename)
```bash
cd /home/user-01/Stark/RPA/us/Fresh/runner
npm run explore2 -- automation-voltusfreight-net enquiry 40 2
```
Arguments: `<portal> <form> <budget> <depth>` — **no CSV filename**. The `40` is the exploration
budget, `2` is depth (multi-hop). You should see, right at the top:
```
NO-CSV mode — the backend AI will synthesize test values (nothing auto-loaded from data/).
```

What it prints, in order:
1. **METRICS / DEPENDENCY EDGES / RULES / FORM MODEL** — the structure it learned.
2. **AI VALUE SYNTHESIS** — every field = the value the AI chose (dropdowns snapped to a real option).
3. **WIDGET LEARNING** — which dropdowns/search boxes it learned (some may be rejected — expected).
4. **RECIPE COMPILE** — the ordered fill plan (`AI-synthesized test values — no CSV`).
5. At the end, two files written:
   - `…/data/enquiry/enquiry.synth.csv`  ← the AI values, **editable**
   - `…/drafts/enquiry.json`             ← the draft recipe the dry-run needs
   and it prints the exact NEXT commands.

> If it says `⚠ AI value synthesis unavailable` → the backend isn't up on :4100 (fix Terminal 2).
> If it says `⚠ NO DRAFT WRITTEN — 0 compilable steps` → copy the whole output and send it back.

---

## Terminal 3 — dry run (fills the live form, DOES NOT submit)
Make sure the Enquiry form is open and fresh in Terminal-1 Chrome, then:
```bash
npm run dryrun -- automation-voltusfreight-net enquiry enquiry.synth.csv
```
Watch the form fill in. It stops before submit and prints how many fields held their value. A
report is saved under `reports/`.

> Expected: fields for the mode the AI picked (say Sea) fill; fields that only appear under a
> different mode (Air/Road-only) show as "field not found" — that is NORMAL, not an error. The one
> flaky search box (Country of Origin) may not hold — also expected.

---

## Terminal 3 — ratify (you approve → saves recipe v1)
Only after the dry-run looks right:
```bash
npm run ratify -- automation-voltusfreight-net enquiry enquiry.synth.csv
```
It re-fills, walks you through each field (you can drop/rebind), asks for the submit button and a
success check, then asks `Commit recipe v1? (y/N)`. Type `y` only if it looks correct. Saved to
`portals/automation-voltusfreight-net/recipes/`.

---

## Important — these are TEST values
The values in `enquiry.synth.csv` are **AI-invented, for testing the fill only**. Before any real
run, open that file and replace the row with real enquiry data. The AI does not know cross-field
rules (e.g. which Incoterms are valid for the mode it picked), so a couple of dropdowns may not
match — fine for a fill test, must be corrected for real use.

## Golden rules
- You do the login. The tool never sees your password.
- Nothing is ever submitted during capture, dry-run, or ratify (until you type `y` AND confirm submit).
- If anything is unexpected, STOP and send the terminal output — don't guess.
