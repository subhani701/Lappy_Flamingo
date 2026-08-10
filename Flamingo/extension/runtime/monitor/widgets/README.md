# widgets/

**Problem this solves:** native `<select>`/checkbox handling
(`../filling/apply-*.ts`) isn't enough for two widget families this portal
uses heavily — server-backed dropdowns/autocompletes, and segmented
button-groups / option tiles (Incoterms, Mode of Shipment, Direction,
Enquiry Type). Both need to find and click an OPTION, not just set a value.

## Key files

- **`dropdown/option-containers.ts`** — `findVisibleOption`, the piece with
  the most bug history in this whole runtime. Read this first if you're
  touching dropdown matching. It scopes to a small allow-list of known overlay
  containers (never the whole page), rejects near-full-viewport "containers",
  and explicitly filters out "+ Create X" / "Add new …" rows before matching.
- **`dropdown/option-rect.ts` / `click-option.ts`** — the two ways to act on a
  found option: a coordinate rect (for the trusted CDP transport) or a direct
  element click (race-free, used by the synthetic tier).
- **`select-by-click/matching.ts`** — pure text matching (`optionMatches`),
  the only part of this widget family testable without a DOM. Token-PREFIX
  matching, not substring — "Sea" must match "Sea" but never "SEALEAD".
- **`select-by-click/group-scope.ts`** — finds a button-group's own label and
  the option container nearest it, so one group's options/active-state can't
  leak into a neighbouring group's read.
- **`select-by-click/select-option.ts`** — the two public entry points
  (`selectOptionPoint`, `readSelectedOption`), composed from the two files above.

## What must never be changed casually

- **The container allow-list and the >90%-viewport rejection** in
  `option-containers.ts` — this is the fix for a real incident (a background
  list cell got matched and clicked, loading the wrong record). Widening the
  search "to be more robust" reopens that bug.
- **The create-row filter** — a fill must only ever select an EXISTING option.
