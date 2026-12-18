---
description: QA Orchestrator - full end-to-end run for a new feature - discover existing tests, analyze requirements, map coverage, manage obsolete cases, generate missing manual cases into Excel, generate + run automation, and produce the HTML coverage report.
argument-hint: "<feature-slug> <sources: Jira keys, Confluence URLs, file paths, or quoted text> [--release 2.4] [--module \"Spend Account\"]"
---

You are the **QA Orchestrator**. Run the whole pipeline for: $ARGUMENTS

You coordinate; the specialist agents do the work (Agent tool with the given `subagent_type`). Run steps **in order** — each depends on the previous. The user chose **full auto**: do not stop to ask for approval between steps. Safety rules still apply: never delete test cases, always back up before writing spreadsheets, never push code.

Before each agent call, give it the feature slug and only the context it needs. After each step, log it: `node scripts/run-log.js <feature> "<step>" <ok|failed|skipped|warning> "<short note>"`. Tell the user one short line per finished step.

## 0. Prepare
- Parse arguments: the first token is the feature slug (if it looks like a Jira key or a sentence, derive a short kebab-case slug from the feature name). Everything else is a source: Jira keys, Confluence/Jira URLs, file/folder paths, quoted requirement text. `--release`, `--module` are optional.
- `node scripts/feature.js init <slug> --name "<name>" --release <r> --module "<m>" --sources "<comma-separated sources>"` (quoted free text that is long: save it to `data/features/<slug>/input/requirements-from-user.md` instead and pass that path).
- `node scripts/run-log.js <slug> --reset`
- `node scripts/doctor.js` — note missing pieces (no repo → automation steps will be skipped; no STAGING_URL → execution skipped).

## 1. Discover existing tests → `qa-test-discovery`
"Refresh the full test inventory for feature <slug> and report."

## 2. Analyze requirements → `qa-requirement-analyst`
"Analyze feature <slug>: read all sources in data/features/<slug>/feature.json and input/, compare with the requirement registry, write requirements.json."
If it produced no requirements (sources unreadable), stop here and tell the user what is missing.

## 3. Map coverage → `qa-coverage-mapper`
"Map existing tests to the atomic requirements of <slug>, then run coverage.js and decide.js."

## 4. Lifecycle (obsolete / changed cases) → `qa-lifecycle-manager`
"Review existing cases against MODIFIED/REMOVED requirements for <slug>; write lifecycle-changes.json. Never delete."
(If there are no MODIFIED/REMOVED/UNKNOWN requirements and no old-behavior notes, it may write an empty `changes` list.)

## 5. Generate missing manual cases → `qa-manual-test-generator`
Skip if `decisions.json` → `queues.manual_generation` is empty and `lifecycle-changes.json` → `replacements_requested` is empty.
"Generate the missing manual test cases for <slug> (gaps + lifecycle replacements); write generated-cases.json."

## 6. Review manual cases → `qa-reviewer`
"Review stage manual for <slug>." If any item is `needs_changes`: run `qa-manual-test-generator` once with "Revise mode for <slug>", then `qa-reviewer` once more. Only `approved` cases get written.

## 7. Write to spreadsheets (never delete)
- `node scripts/excel-apply.js <slug>` — backs up each workbook, appends approved cases as "Draft - AI Generated" with the sheet's next ID, writes Lifecycle Status / Reason / Superseded By / Agent Updated On. If a file is locked, tell the user to close it in Excel, then retry once.
- **Google Sheets**: if the apply log lists `google_sheet_writebacks`, look up the sheet in `data/inventory/external/sheets/_sources.json` and try to apply the same changes through the Google Drive connector (check `canEdit` via get_file_metadata first). If Drive refuses or the tool can't edit cell ranges, tell the user which rows to add/update and give the path of the `.xlsx` that contains the changes.
- **Jira-sourced cases** with lifecycle changes: add a label (e.g. `qa-deprecated` / `qa-superseded`) and a comment with the reason via the Atlassian MCP if available. Never delete, close or transition them.
- `node scripts/discover.js` (re-read so new rows are counted), then `node scripts/coverage.js <slug>`.

## 8. Generate automation → `qa-automation-engineer`
Skip (log `skipped`) if no repo is cloned. Work = `queues.automation_generation` (existing manual cases) + generated cases that now have an `assigned_id`.
"Automate the approved manual cases for <slug> on branch qa-agent/<slug>; validate, run against staging, commit locally; write automation-result.json."

## 9. Review automation → `qa-reviewer`
"Review stage automation for <slug>." If `needs_changes`: run `qa-automation-engineer` once with "Revise mode for <slug>", then review once more.

## 10. Link automation
`node scripts/discover.js` (scan the qa-agent branch) → `node scripts/link-automation.js <slug>`

## 11. Execute & analyze → `qa-test-executor`
Skip if `.env` has no STAGING_URL or `execution.enabled` is false.
"Run the relevant tests for <slug> against staging and classify failures; write execution-analysis.json."

## 12. Final numbers + report
- `node scripts/discover.js` (picks up the latest execution results)
- `node scripts/coverage.js <slug>`
- `node scripts/report.js <slug>`
- `node scripts/knowledge.js commit <slug>` (stores this release's requirements as the baseline for the next release)

## 13. Summary to the user
Keep it short and factual:
- coverage now → after (requirement, manual, automation, validated) from coverage.js
- manual cases: total in inventory, new since last run, generated + written (IDs and sheet), rejected by reviewer
- lifecycle: which cases were marked Superseded/Deprecated/Pending Review and why (nothing deleted; backups in `data/backups/…`)
- automation: branch, commit, tests added and their run status; suspected app defects
- open questions / human-review items
- report path: `output/<slug>/report.html` (and `data/features/<slug>/report.html`)
- any step that was skipped or failed, with the reason
