# Run the Enquiry design-time capture — step by step

Goal: point the tool at the **live New Enquiry form** and produce a recipe.
You will use **3 terminals**. Nothing is ever submitted. Take it one step at a time.

Big picture: **you log into Voltus in a special Chrome → the tool reads that form → it learns
how to fill it → you check it → you approve it.** The tool never types your password and never
clicks Submit.

---

## Terminal 1 — the special Chrome (login happens here, by you)

Close any Chrome first is NOT needed — this uses a separate profile.

```bash
google-chrome --remote-debugging-port=9222 --user-data-dir="$HOME/chrome-automation"
```

In THIS Chrome window:
1. Log into Voltus (username, password, MFA — all by hand).
2. Navigate to the **New Enquiry** form so it is the visible tab.
3. Leave it open.

> Why: the tool attaches to this already-logged-in window. It cannot (and must not) log in for you.

---

## Terminal 2 — the backend (the AI lives here, on port 4100)

If an old backend is still running on 4000, stop it first:
```bash
fuser -k 4000/tcp 2>/dev/null   # ok if it prints nothing
```

Start the backend:
```bash
cd /home/user-01/Stark/RPA/us/Fresh/backend
npm start
```
Leave it running. In a THIRD terminal, confirm it's up:
```bash
curl -s http://localhost:4100/healthz     # expect: {"ok":true}
```

> Why: the one AI call (mapping data columns → form fields) happens on the backend, which holds
> the API key. The runner talks to it at :4100.

---

## Terminal 3 — run the pipeline (the runner)

```bash
cd /home/user-01/Stark/RPA/us/Fresh/runner
npm run explore2 -- automation-voltusfreight-net enquiry Enquiry_Master.csv 40 2
```

What the 5 arguments mean:
- `automation-voltusfreight-net` = the portal id (folder under `portals/`)
- `enquiry` = the form id
- `Enquiry_Master.csv` = the data file (already in place)
- `40` = exploration budget (how many interactions to try)
- `2` = exploration depth (`2` = multi-hop: find fields hidden two choices deep)

This one command does the whole design-time flow: **capture → explore → classify → find
dependencies → build the model (UFM) → AI binding → compile a draft recipe → save artifacts.**
It prints a manifest at the end like:
```
ARTIFACT MANIFEST — automation-voltusfreight-net/enquiry @ ...
  CAPTURE        ✓  captures/enquiry.snapshot.json  (abc123…)
  WIDGET GRAPH   ✓  graphs/enquiry.widget.json      (…)
  UFM            ✓  ufm/enquiry.ufm.json            (…)
  BINDINGS       ✓  bindings/enquiry.bindings.json  (…)
  ...
```

> It never submits, and it puts the form back after each probe.

Look at what it produced:
```bash
ls -R /home/user-01/Stark/RPA/us/Fresh/portals/automation-voltusfreight-net/captures \
      /home/user-01/Stark/RPA/us/Fresh/portals/automation-voltusfreight-net/ufm \
      /home/user-01/Stark/RPA/us/Fresh/portals/automation-voltusfreight-net/bindings
```

---

## Step 4 — DRY RUN (fill the form for real, but DO NOT submit)

Make sure the Enquiry form (Terminal-1 Chrome) is open and fresh, then:
```bash
cd /home/user-01/Stark/RPA/us/Fresh/runner
npm run dryrun -- automation-voltusfreight-net enquiry Enquiry_Master.csv
```
Watch the Chrome window: fields should fill in. It STOPS before submit and prints how many
fields actually held their value. A report is saved to `reports/enquiry.dryrun.json`.

> Why: this is the safety check — it proves our field mapping matches today's real form.

---

## Step 5 — RATIFY (you approve → save the official recipe v1)

Only after the dry-run looks right:
```bash
cd /home/user-01/Stark/RPA/us/Fresh/runner
npm run ratify -- automation-voltusfreight-net enquiry Enquiry_Master.csv
```
It shows the recipe and asks `Commit recipe v1? (y/N)`. Type `y` only if it looks correct.
Saved to `portals/automation-voltusfreight-net/recipes/`.

---

## If something goes wrong (read the message, then):

- **"No portal tab found"** → Terminal-1 Chrome isn't on the Enquiry form, or not on :9222.
  Re-open it with the command in Terminal 1 and navigate to the form.
- **"map-model unavailable" / binding warning** → backend isn't up on :4100.
  Restart Terminal 2 and re-check `curl http://localhost:4100/healthz`.
- **Some widgets show ✗ / rejected** → EXPECTED on the first run of a complex form. Copy the
  whole terminal output and send it back — that's the evidence we iterate on. Do NOT try to
  "fix" the form or force anything.
- **Cargo table not captured** → known: the repeatable cargo section isn't wired for live
  detection yet. Everything else should capture.

## The golden rules
- You do the login. The tool never sees your password.
- Nothing is ever submitted during capture or dry-run.
- If anything is unexpected, STOP and send the terminal output — don't guess.
