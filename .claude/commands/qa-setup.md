---
description: One-time project onboarding - configure Excel paths, Google Sheets, Jira/Confluence, the automation GitHub repo and staging URL, then verify everything.
argument-hint: "[GitHub repo URL]"
---

Onboard the project for the QA agents. Arguments (optional): $ARGUMENTS

1. Run `npm install` if `node_modules/` is missing, then `node scripts/doctor.js`.
2. Read `config/project.config.json`. Ask the user (AskUserQuestion, one round, only for values that are still empty or default) for:
   - project name
   - GitHub URL of the automation repo (use $ARGUMENTS if it is a URL) → `automation.repo_url`
   - folder(s) holding the manual-test Excel files → `manual_tests.excel.paths` (default `inputs/manual-tests`; absolute paths allowed)
   - Google Sheets URLs with test cases (optional) → `manual_tests.google_sheets` as `[{ "name": "...", "url": "..." }]`
   - Jira project key (and JQL for test cases if they live in Jira/Xray/Zephyr) → `requirements.jira_project_key`, `manual_tests.jira_tests`
   - Confluence space key (optional)
   - staging URL → goes into `.env` as `STAGING_URL` (create `.env` from `.env.example` if missing; never put secrets in the config file, never print secret values back)
3. Update `config/project.config.json` with the answers.
4. `node scripts/repo.js sync` (clone), then `node scripts/repo.js install` (repo dependencies + Playwright browsers). If cloning fails on authentication, tell the user to sign in with Git Credential Manager or put a `GITHUB_TOKEN` in `.env`.
5. Check connectors: look for Atlassian MCP tools (ToolSearch "jira") and Google Drive tools (ToolSearch "google drive"). If missing, tell the user how to connect them (claude.ai connector settings, or `claude mcp add` / `/mcp`) — the agents still work with Excel + local docs without them.
6. Run the **qa-test-discovery** agent to build the first inventory, then show: cases per file/sheet, the detected column mapping per sheet, skipped sheets, automation tests found, repo conventions (`node scripts/inventory.js conventions`).
7. Finish with `node scripts/doctor.js` and a short list of anything still missing.
