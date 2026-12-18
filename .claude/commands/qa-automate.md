---
description: Automate specific existing manual test cases (by ID) or all automation gaps of an analyzed feature, then review, link, run and update the report.
argument-hint: "<feature-slug> [TC-101 TC-102 ...]"
---

Arguments: $ARGUMENTS — first token is the feature slug; remaining tokens (optional) are manual test case IDs.

1. If `data/features/<slug>/decisions.json` does not exist, tell the user to run `/qa-analyze <slug> <sources>` first (unless only case IDs are given: then `node scripts/feature.js init <slug>` and continue).
2. `node scripts/discover.js` (fresh inventory, so newly added Excel rows are included). If a requested case ID is not in the inventory, say so and continue with the rest.
3. `qa-automation-engineer` agent: "Automate for <slug>: <case IDs, or 'all items in queues.automation_generation plus generated cases with assigned_id'>."
4. `qa-reviewer` agent: "Review stage automation for <slug>." Revise once if needed.
5. `node scripts/discover.js` → `node scripts/link-automation.js <slug>`
6. `qa-test-executor` agent (if STAGING_URL is set).
7. `node scripts/discover.js` → `node scripts/coverage.js <slug>` → `node scripts/report.js <slug>`
8. Summarize: branch/commit, tests and status, coverage change, report path.
