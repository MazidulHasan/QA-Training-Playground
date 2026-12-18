# QA Coverage Intelligence Agents (Claude Code)

A set of Claude Code agents plus deterministic Node.js scripts that, for every new feature:

1. re-read all existing manual test cases (Excel, Google Sheets, Jira/Xray) and the Playwright/Postman automation repo,
2. break the feature into atomic requirements and compare old vs new behavior,
3. map existing tests to requirements using their actual steps and assertions as evidence,
4. calculate manual, automation and validated coverage (deterministically),
5. mark obsolete cases (Deprecated / Superseded) **without deleting anything**,
6. generate only the missing manual cases and append them to your Excel,
7. generate Playwright automation on a local branch, run it against staging, and commit it locally,
8. publish an HTML coverage dashboard.

---

## 1. One-time setup

```bash
cd QaProjectAgent
npm install                     # exceljs, @babel/parser, mammoth
cp .env.example .env            # then set STAGING_URL (+ test user vars your repo needs)
```

Put your manual-test Excel files in `inputs/manual-tests/` (any file names, any number of sheets), or point the config at another folder.

Open the folder in Claude Code (VS Code extension or `claude` in a terminal) and run:

```
/qa-setup https://github.com/your-org/your-automation-repo
```

It asks for anything missing (project name, Excel folders, Google Sheet URLs, Jira key, staging URL), clones the repo into `workspace/repo`, installs its dependencies and Playwright browsers, checks the connectors, builds the first inventory and shows you how each sheet's columns were understood.

### Connectors
- **Jira / Confluence:** connect the Atlassian connector (claude.ai → Settings → Connectors, or `claude mcp add` / `/mcp`). It's used to read stories, acceptance criteria, linked issues and pages, and to import Jira/Xray test cases.
- **Google Sheets:** the Google Drive connector. Sheets are read on every run. Writes are attempted, and if Drive refuses, you get an `.xlsx` with the changes and a list of the rows to update.
- Without the connectors, everything still works with Excel and local documents.

### Optional: let full-auto runs proceed without permission prompts
Create `.claude/settings.json` yourself if you want this (I didn't write it, because it grants permissions):
```json
{
  "permissions": {
    "allow": ["Bash(node scripts/*)", "Bash(git -C workspace/repo add*)", "Bash(git -C workspace/repo commit*)", "Bash(git -C workspace/repo diff*)", "Bash(git -C workspace/repo status*)"],
    "deny": ["Bash(git push*)", "Bash(git -C workspace/repo push*)"]
  }
}
```

---

## 2. Daily use

| Command | What it does |
|---|---|
| `/qa-run <feature> <sources…>` | **Full pipeline, fully automatic**: discover → requirements → coverage → lifecycle → generate manual cases → review → write to Excel → generate automation → review → run on staging → report |
| `/qa-analyze <feature> <sources…>` | Analysis only: coverage, gaps, and proposed lifecycle changes. Writes nothing to Excel and generates nothing |
| `/qa-discover` | Re-read all test cases and automation. Shows totals, **new since last run**, duplicates, and column mappings |
| `/qa-report <feature>` | Re-read everything, automatically map any newly added Excel cases to the feature, recalculate, and rebuild the dashboard |
| `/qa-automate <feature> [TC-1 TC-2…]` | Automate specific existing manual cases (or all automation gaps) |
| `npm run ui` | Browser control panel for all of the above (see 2a) |

**Sources** can be any mix of Jira keys, Jira/Confluence URLs, file or folder paths (PDF, images, .docx, .xlsx, .md), and quoted text:

```
/qa-run transaction-limits SPEND-105 SPEND-110 https://acme.atlassian.net/wiki/spaces/PAY/pages/123 inputs/docs/limits-v2.pdf --release 2.4 --module "Spend Account"
/qa-analyze weekly-limits "Users can now set a weekly limit up to $5,000; daily limit max raised to $1,000"
```

You can also drop screenshots, designs and PDFs into `data/features/<feature>/input/` before running.

**Output:** `output/<feature>/report.html`. Open it in a browser. All intermediate JSON is in `data/features/<feature>/`.

---

## 2a. Control panel (point and click)

```
npm run ui
```

This opens **http://127.0.0.1:4321** in your browser. Pick an action (Full run, Analyze only, Automate, Refresh report, Discover, Setup), then fill in the feature, Jira keys, Confluence links, and documents (drag and drop), or paste requirement text. Press **Execute**.

- The panel runs the same slash commands through the Claude Code CLI in headless mode (`claude -p`). Progress, agent steps and tool output stream into the page. The **Stop** button ends the run.
- Uploaded requirement documents are saved in `inputs/requirements/<feature>/`. Pasted text is saved there as `pasted-<time>.md`. Excel files dropped on the *Manual test files* card go to `inputs/manual-tests/`, and existing files are never overwritten.
- Headless runs can't ask for permission. Under *Advanced*, edit the list of tools a run may use without asking. `git push` is always blocked.
- The server only listens on 127.0.0.1 and rejects requests from other web pages. Run logs go to `data/ui-runs/`.
- Use another port with `node scripts/ui-server.js --port 5000`. Start it without opening the browser with `--no-open`. If `claude` isn't on PATH, set `CLAUDE_BIN` to its full path.

## 3. How Excel is handled

- **Re-read on every run.** Nothing is cached, so rows you add by hand are counted on the next `/qa-discover`, `/qa-report` or `/qa-run`. The console and report show *"N new since last run"*.
- **Dynamic structure.** Every workbook in the configured folders and every sheet is scanned. The header row is found automatically (title rows above it are fine), and columns are recognized by meaning: `TC ID`, `Test Case Id` and `S.No` (fallback) all mean ID; `Test Scenario`, `Title` and `Summary` mean title; `Test Steps`, `Procedure` and `Action` mean steps; and so on. Sheets that aren't test cases (summaries, charts) are skipped and reported.
- Supported layouts: one row per case with numbered steps in a cell, or one row per step with the ID on the first row only (or repeated).
- If a column is misread, add an override in `config/project.config.json`:
  ```json
  "column_mapping_overrides": { "Spend Tests.xlsx::Limits": { "title": "Scenario Name", "requirement": "Story" } }
  ```
- **Writing (never deletes):**
  - A timestamped backup of every workbook goes to `data/backups/` before any change.
  - Four columns are added at the end of the header row if missing: **Lifecycle Status**, **Lifecycle Reason**, **Superseded By**, **Agent Updated On**.
  - Obsolete cases stay in place with status `Deprecated` (feature removed), `Superseded` (replaced by a new version, with the ID of the new case), or `Pending Review` (not certain).
  - New cases are appended under the existing rows with the sheet's next ID (e.g. TC-0146), formatted like the rows above, with status `Draft - AI Generated`.
  - Rows deleted from a sheet by a person are still remembered in `data/knowledge/test-case-registry.json`.
- **Close the workbook in Excel before a run.** A locked file can't be written; the agent will tell you if that happens.

## 4. How coverage is counted

All numbers come from `scripts/coverage.js`. The AI never calculates them.

- **Requirement coverage**: in-scope requirements with a full manual or automated test ÷ in-scope requirements
- **Manual coverage** and **automation coverage** are calculated separately
- **Validated automation**: the covering automated test passed on its latest run
- **Scenario automation**: mapped manual scenarios that have automation
- **Now vs After**: "Now" counts only `Active` and `Modified` cases. "After" adds approved AI-generated drafts and new automation.
- Deprecated and superseded cases are counted separately in the inventory and never count as coverage.
- A test only counts if its steps and assertions actually verify the requirement. Mappings with confidence below 0.6 are routed to human review.

## 5. Automation

- The repo is cloned from your GitHub link into `workspace/repo`, or the current folder is used when `automation.local_path` is `"."` (see section 7). Generated tests go on the local branch `qa-agent/<feature>` and are **committed locally, never pushed**. Review with `git -C workspace/repo log -p`, then push or open a PR yourself.
- The agent follows the repo's own conventions (JS or TS, page objects, fixtures, locator style) and puts the manual case ID in each test title so tests and cases stay linked.
- Tests run against `STAGING_URL` from `.env`, which is also exported as `BASE_URL`. Failures are classified as app defect, test issue, environment, test data, or flaky. The agent never weakens an assertion to make a test pass.

## 6. Folder map

```
.claude/agents/      8 specialist agents
.claude/commands/    /qa-setup /qa-run /qa-analyze /qa-discover /qa-report /qa-automate (orchestrator)
config/              project.config.json  (project adapter: paths, repo, integrations, thresholds)
ui/                  control panel page (npm run ui)
scripts/             deterministic services (Excel I/O, AST scan, coverage, decisions, runner, report)
inputs/manual-tests/ your Excel files (default location)
data/                inventory, knowledge registries, feature work, execution history, backups
workspace/repo/      cloned automation repo
output/<feature>/    report.html
```

## 7. Moving the kit into another repository

Full step-by-step guide with copy commands: [MOVING-TO-MAIN-REPO.md](MOVING-TO-MAIN-REPO.md).

**Copy these:**

| Copy | Notes |
|---|---|
| `.claude/agents/` and `.claude/commands/` | If the target already has `.claude/`, copy just these two folders into it. Don't overwrite its `settings.json` |
| `scripts/` (including `lib/` and `scripts/package.json`) | `scripts/package.json` makes these files ES modules even if the target's package.json is CommonJS. If the target already has a `scripts/` folder, check for name clashes first |
| `ui/` | The control panel |
| `config/project.config.json` | Then edit it (see below). If the target already has a `config/` folder, that's fine, only this file is added |
| `.env.example` | Then create a new `.env` from it. Never copy `.env` |
| `CLAUDE.md` | If the target already has one, paste this file's sections into it |
| `README.md` | Optional. If the target has its own, save this one as `docs/QA-AGENT.md` |
| `inputs/manual-tests/` | Your Excel files (or point `manual_tests.excel.paths` at their existing location) |

**Don't copy:** `node_modules/`, `package-lock.json`, `data/`, `output/`, `workspace/`, `.env`. To keep history (registries, past coverage), you can copy `data/knowledge/` and `data/executions/`.

**package.json:** add the three `dependencies` (`@babel/parser`, `exceljs`, `mammoth`) and, optionally, the scripts `"qa:ui": "node scripts/ui-server.js"` and `"qa:doctor": "node scripts/doctor.js"`. Don't add `"type": "module"` to the target's root package.json. Then run `npm install`.

**.gitignore:** add `.env`, `data/`, `output/`, `workspace/`, `inputs/requirements/`. If the Excel files are sensitive, add `inputs/manual-tests/` as well.

**config/project.config.json:**
- Set `project_id` and `project_name`.
- **Kit inside the Playwright test repo itself:** set `automation.local_path` to `"."`. `repo_url` can stay empty because nothing is cloned. The agents then create the `qa-agent/<feature>` branch in that working copy, so commit the kit first and have a clean working tree before a full run or an automate run. The agent's own folders (`scripts/`, `data/`, `ui/`, `.claude/`, …) are not counted as tests.
- **Kit in a different repo from the tests:** keep `local_path: "workspace/repo"` and set `repo_url` (or run `/qa-setup <url>`).
- Check `execution.test_command` / `install_command`, `manual_tests.excel.paths`, `requirements.jira_project_key` and `confluence_space_key`.

Then run `node scripts/doctor.js` and `/qa-discover` (or **Discover** in the control panel) to confirm the counts.

## 8. Troubleshooting

| Symptom | Fix |
|---|---|
| A sheet is "skipped: no test-case header row detected" | Add a column override, or check that the header row is within the first 20 rows (`header_scan_rows`) |
| "File is locked" | Close the workbook in Excel and re-run |
| Clone fails | Sign in to GitHub with Git Credential Manager, or set `GITHUB_TOKEN` in `.env` |
| Playwright did not produce a JSON report | `node scripts/repo.js install`, then check the repo's own `npx playwright test` works |
| Coverage didn't change after adding Excel rows | Run `/qa-report <feature>`. It maps new rows to the feature's requirements |
| Check the setup | `node scripts/doctor.js` |
