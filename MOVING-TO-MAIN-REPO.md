# Moving the QA agent kit into your main repository

These steps install the QA Coverage agents (agents, commands, scripts and the control panel) into another repository, so the same workflow runs for that project.

## 1. What to copy

| Copy | Notes |
|---|---|
| `.claude/agents/` and `.claude/commands/` | If the main repo already has a `.claude/` folder, copy just these two folders into it. Don't overwrite its `settings.json`. |
| `scripts/` (including `lib/` and `scripts/package.json`) | `scripts/package.json` makes these files ES modules even if the main repo's `package.json` is CommonJS. If the main repo already has a `scripts/` folder, check for file-name clashes first. |
| `ui/` | The control panel page. |
| `config/project.config.json` | Edit it afterwards (step 4). |
| `.env.example` | Create a new `.env` from it in the main repo. |
| `CLAUDE.md` | If the main repo already has one, paste this file's sections into it instead of replacing it. |
| `inputs/manual-tests/` | Your Excel files (or point `manual_tests.excel.paths` at where they already are). |
| `README.md` (optional) | If the main repo has its own README, save this one as `docs/QA-AGENT.md`. |

**Don't copy:** `node_modules/`, `package-lock.json`, `data/`, `output/`, `workspace/`, `.env`.

To keep history (requirement versions, test-case registry, past runs), you may also copy `data/knowledge/` and `data/executions/`.

### Copy commands (PowerShell)

Set the two paths, then run:

```powershell
$src = "D:\Rumman Files\GitProjects\QaProjectAgent"
$dst = "D:\path\to\main-repo"

robocopy "$src\.claude\agents"   "$dst\.claude\agents"   /E
robocopy "$src\.claude\commands" "$dst\.claude\commands" /E
robocopy "$src\scripts"          "$dst\scripts"          /E
robocopy "$src\ui"               "$dst\ui"               /E
robocopy "$src\config"           "$dst\config"           project.config.json
robocopy "$src"                  "$dst"                  .env.example
robocopy "$src\inputs\manual-tests" "$dst\inputs\manual-tests" /E
# CLAUDE.md: copy only if the main repo has none, otherwise merge by hand
if (-not (Test-Path "$dst\CLAUDE.md")) { Copy-Item "$src\CLAUDE.md" "$dst\CLAUDE.md" }
```

`robocopy` never deletes files in the destination with these options.

## 2. package.json

In the main repo's `package.json`:

- Add these to `dependencies`:
  ```json
  "@babel/parser": "^7.26.0",
  "exceljs": "^4.4.0",
  "mammoth": "^1.8.0"
  ```
- Optionally add these scripts:
  ```json
  "qa:ui": "node scripts/ui-server.js",
  "qa:doctor": "node scripts/doctor.js"
  ```
- **Don't** add `"type": "module"` to the root `package.json`, because it could break the repo's existing CommonJS config. `scripts/package.json` already handles it for the kit's scripts.

Then run `npm install`. Node 20.12 or newer is required.

## 3. .gitignore

Add:

```
.env
data/
output/
workspace/
inputs/requirements/
```

If the Excel files contain sensitive data, also add `inputs/manual-tests/`.

## 4. config/project.config.json

- Set `project_id` and `project_name`.
- Choose the case that matches your setup:
  - **The main repo is the Playwright test repo itself:** set
    ```json
    "automation": { "local_path": ".", "repo_url": "" }
    ```
    (keep the other `automation` keys). Nothing is cloned. The agents create the `qa-agent/<feature>` branch in this same working copy and commit there locally, and they never push. The kit's own folders (`scripts/`, `data/`, `ui/`, `.claude/`, `inputs/`, `output/`, `workspace/`) are not counted as tests.
  - **The tests live in a different repo:** keep `"local_path": "workspace/repo"` and set `repo_url` to that repo's GitHub URL (or run `/qa-setup <url>`).
- Check these settings:
  - `execution.test_command`: how the repo runs Playwright (default `npx playwright test`)
  - `execution.install_command`
  - `manual_tests.excel.paths`
  - `requirements.jira_project_key`
  - `requirements.confluence_space_key`

## 5. .env

Copy `.env.example` to `.env` and fill in at least `STAGING_URL`. Add test user credentials and `GITHUB_TOKEN` only if needed. Never commit `.env`.

## 6. Commit the kit (when using `local_path: "."`)

The branch step requires a clean working tree. Before the first **Full run** or **Automate** run, commit the copied kit files on your normal branch:

```
git add .claude scripts ui config CLAUDE.md .env.example .gitignore package.json package-lock.json
git commit -m "Add QA coverage agent kit"
```

## 7. Verify

1. `node scripts/doctor.js`: everything should be `[ok]` except optional items.
2. `npm run qa:ui` (or `node scripts/ui-server.js`), then choose **Discover** and press **Execute**. You can also run `/qa-discover` in Claude Code.
3. Check that the manual case and automated test counts match what you expect.
4. Connect the Atlassian (Jira/Confluence) and Google Drive connectors in Claude Code if you use them.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Cannot use import statement outside a module` | `scripts/package.json` wasn't copied. |
| `Cannot find package 'exceljs'` | The dependencies weren't added, or `npm install` wasn't run. |
| "Uncommitted changes … Commit or stash them first" | Commit or stash your work, and make sure `data/` and `output/` are in `.gitignore`. |
| Agent's own files show up as tests | `automation.local_path` must be exactly `"."`. |
| Control panel says "Claude CLI missing" | Install Claude Code, or set `CLAUDE_BIN` to the full path of `claude.exe`. |
