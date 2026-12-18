---
description: Recalculate coverage for a feature from the current spreadsheets/repo state (new manual cases are picked up and mapped automatically) and regenerate the HTML dashboard.
argument-hint: "<feature-slug>"
---

For feature `$ARGUMENTS` (if empty, run `node scripts/feature.js list` and ask which one):

1. `node scripts/discover.js` — re-reads every spreadsheet from disk, so cases added manually since the last run are counted in the inventory.
2. If the output shows **new or changed cases since the last run** (`node scripts/inventory.js stats` → `diff.manual_added` / `manual_changed` > 0), run the `qa-coverage-mapper` agent with:
   "Incremental mode for <slug>: evaluate only these new/changed case uids against the existing requirements and add/update their mappings; keep all other mappings: <list uids from data/inventory/inventory.json → diff.manual_added and diff.manual_changed>."
   This is what makes newly added manual cases count toward the feature's coverage.
3. `node scripts/coverage.js <slug>` and `node scripts/decide.js <slug>`
4. `node scripts/report.js <slug>`
5. Show the coverage lines, how many new cases were found and how many of them were mapped to this feature, and the report path `output/<slug>/report.html`.
