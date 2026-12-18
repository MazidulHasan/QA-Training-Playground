---
description: Analysis only (no writes, no generation) - "How much of this new feature is already tested, and exactly what is missing?" Discovers tests, analyzes requirements, maps coverage, proposes lifecycle changes, and produces the HTML report.
argument-hint: "<feature-slug> <sources: Jira keys, Confluence URLs, file paths, or quoted text> [--release 2.4] [--module \"Spend Account\"]"
---

Run steps 0–4 of the `/qa-run` pipeline for: $ARGUMENTS
(Read `.claude/commands/qa-run.md` for the exact step instructions.)

0. Prepare the feature workspace (`node scripts/feature.js init …`, `node scripts/run-log.js <slug> --reset`).
1. `qa-test-discovery` agent
2. `qa-requirement-analyst` agent
3. `qa-coverage-mapper` agent (mappings → coverage.js → decide.js)
4. `qa-lifecycle-manager` agent — proposals only

Do **not** run excel-apply, the generators, or test execution. Then:
- `node scripts/excel-apply.js <slug> --dry-run` (shows which lifecycle statuses *would* be written)
- `node scripts/report.js <slug>`

Summarize: coverage percentages, each requirement's manual/automation state, the decision queues (what would be generated/automated/executed), proposed lifecycle changes, open questions, and the report path `output/<slug>/report.html`. Tell the user they can continue with `/qa-run <slug>` to generate and write.
