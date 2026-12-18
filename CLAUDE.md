# QA Coverage Intelligence & Test Lifecycle agents

This folder is a QA platform driven by Claude Code. It answers "How much of this new feature is already tested, and exactly what is missing?" and then fills the gaps. Design source: `ProjectDetails.txt`.

## Architecture
- **Orchestrator** = the slash commands in `.claude/commands/` (`/qa-run` is the full pipeline). Subagents cannot call other subagents, so orchestration always happens in the main session.
- **Specialist agents** in `.claude/agents/`: qa-test-discovery, qa-requirement-analyst, qa-coverage-mapper, qa-lifecycle-manager, qa-manual-test-generator, qa-reviewer, qa-automation-engineer, qa-test-executor.
- **Deterministic services** in `scripts/` (Node.js, no AI): Excel/CSV reading and writing, repo AST scanning, coverage math, decision matrix, validation, test execution, report. AI interprets; scripts do bookkeeping.
- **Project adapter** = `config/project.config.json` + `.env` (secrets) + connectors (Atlassian MCP, Google Drive). To connect another project, change the config — not the agents.

## Non-negotiable rules
1. **Never delete a test case** (Excel rows, Google Sheet rows, Jira issues, registry entries). Obsolete cases get a Lifecycle Status (Deprecated / Superseded / Pending Review) via `scripts/excel-apply.js`, which backs up every workbook to `data/backups/` first.
2. **Spreadsheets are re-read on every run** (`node scripts/discover.js`); never rely on a cached copy. Column positions/names vary — the reader maps them by meaning; fix wrong mappings with `manual_tests.excel.column_mapping_overrides` in the config.
3. **Coverage numbers come only from `scripts/coverage.js`.** Never state a percentage you computed yourself.
4. A test covers a requirement only if its steps/assertions verify it. Titles and file names are not evidence.
5. Never invent previous business rules; unknown → `UNKNOWN` + open question.
6. Automation work happens only on the local `qa-agent/<feature>` branch of the automation repo (`automation.local_path`, default `workspace/repo`); commit locally, **never push**. Never weaken an assertion to make a test pass.
7. Every agent output file is checked with `node scripts/validate.js <feature> <kind>` before moving on.
8. Secrets live only in `.env` (git-ignored). Never print them or write them into config, data or reports.

## Data layout
- `inputs/manual-tests/` — default folder for the user's Excel files (any names, any sheets)
- `data/inventory/` — inventory.json (rebuilt each run), column-mappings.json, `external/` (Google Sheets CSV exports, Jira test JSON)
- `data/knowledge/` — requirements-registry.json (versioned requirements across releases), test-case-registry.json (every case ever seen)
- `data/features/<slug>/` — feature.json, input/, requirements.json, mappings.json, coverage.json, decisions.json, lifecycle-changes.json, generated-cases.json, review-*.json, automation-result.json, execution-analysis.json, report.html
- `data/executions/` — test run history and latest status per test
- `workspace/repo/` — clone of the automation repo (or the current folder when `automation.local_path` is `"."`)
- `ui/` + `scripts/ui-server.js` — local control panel; runs the slash commands headless via `claude -p`
- `output/<slug>/report.html` — the dashboard

## Useful commands
`npm run ui` (browser control panel) · `node scripts/doctor.js` · `node scripts/discover.js` · `node scripts/inventory.js stats|search|case|asset|support|conventions|sheets` · `node scripts/coverage.js <f>` · `node scripts/decide.js <f>` · `node scripts/excel-apply.js <f> [--dry-run]` · `node scripts/run-tests.js <f> --files a,b [--list-only]` · `node scripts/report.js <f>` · `node scripts/repo.js sync|branch|install|status` · `node scripts/knowledge.js show|commit`

## This repository (QA Training Playground)
- The kit is installed in the test repo itself: `automation.local_path` is `"."`. The Playwright suite lives in `automation/` (its own `package.json`), so `execution.test_command` runs `automation/node_modules/@playwright/test/cli.js` with `--config automation/playwright.config.js`.
- Manual test cases are the CSV files in `docs/manual-test-cases/` (one per module, ids like `TC-AUTH-012`, requirement column "Related Story" = Jira MJ keys). Playwright tests reference them with tags: `test("…", { tag: ["@TC-AUTH-012"] }, …)`.
- The kit's environment file is `.env.qa-agent` (git-ignored; template `.env.qa-agent.example`). The project `.env` holds the Docker stack's secrets and is not used by the kit.
- The automation suite resets the training database before a run unless `RESET_DB=false`.
- The coverage dashboard v2 (`automation/coverage/server-v2.js`, port 4401) runs the `/qa-*` commands through `scripts/ui-server.js` on port 4322.
