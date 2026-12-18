# Handoff prompt: install the QA agent kit in another repo

Use this to get a Claude Code session in your **main repository** to install this kit. The prompt describes the whole system, tells the session what to read, has it inspect the repo before changing anything, and sets the safety rules for the install.

Related: [MOVING-TO-MAIN-REPO.md](MOVING-TO-MAIN-REPO.md) (the manual procedure the session will follow).

---

## Step 1: Give the session access to this folder

Open a terminal in the main repo and start Claude Code with this kit folder added:

```
claude --add-dir "D:\Rumman Files\GitProjects\QaProjectAgent"
```

If a session is already open, run this inside it instead:

```
/add-dir D:\Rumman Files\GitProjects\QaProjectAgent
```

## Step 2: Paste this prompt as your first message

````text
I want to install a QA agent kit into this repository. It is fully built and tested in another folder on this machine:

  D:\Rumman Files\GitProjects\QaProjectAgent

## What the kit does
For each new feature it answers "How much of this feature is already tested, and exactly what is missing?", then fills the gaps:
1. Reads all existing manual test cases from Excel. Every workbook and sheet is read fresh on each run, header rows and columns are detected by meaning, and newly added rows are always counted. It can also read Google Sheets and Jira/Xray/Zephyr.
2. Scans the Playwright (JS/TS) and Postman automation.
3. Breaks the feature's requirements (Jira, Confluence, PDFs, images, docs, pasted text) into small testable requirements and compares them with the previous release.
4. Maps the existing tests to those requirements by their real steps and assertions, never by title. The coverage numbers come only from a script.
5. Marks outdated test cases Deprecated / Superseded / Pending Review in new Excel columns. It never deletes a test case.
6. Writes only the missing manual cases into the Excel files, after a backup.
7. Generates Playwright tests on a local `qa-agent/<feature>` branch and commits them locally. It never pushes.
8. Runs the tests on staging, classifies failures, and produces an HTML coverage dashboard.

It is built from:
- 8 subagents in `.claude/agents/`
- 6 slash commands in `.claude/commands/` (`/qa-run` is the orchestrator)
- deterministic Node scripts in `scripts/`
- a browser control panel (`ui/` and `scripts/ui-server.js`)
- one project adapter file, `config/project.config.json`

## Read these first (in the kit folder)
1. `MOVING-TO-MAIN-REPO.md`: the installation procedure. Follow it.
2. `CLAUDE.md`: the architecture and the non-negotiable rules.
3. `README.md`: usage, plus how Excel and coverage are handled.
4. `ProjectDetails.txt`: the original design, for background only.

## Then inspect THIS repo before changing anything, and tell me what you find
- Is this repo the Playwright/Postman test repo itself? If yes, set `automation.local_path` to `"."`. If the tests live in another repo, keep `workspace/repo` and ask me for its GitHub URL.
- Does `package.json` exist? Is it CommonJS or ESM? What are the test and install commands? Is it TypeScript or JavaScript?
- Do `.claude/`, `scripts/`, `config/`, `ui/`, `CLAUDE.md` or `.gitignore` already exist? List any file-name clashes.
- Where do the manual test Excel files live? What are the Jira project key and Confluence space, if you can tell?
If anything is unclear, ask me before installing.

## Install rules
- Copy only what the guide lists. Never copy `node_modules/`, `package-lock.json`, `data/`, `output/`, `workspace/` or `.env`.
- Merge into existing files instead of overwriting them:
  - add the 3 dependencies to `package.json`, and do NOT add `"type": "module"` at the root
  - append to `.gitignore`
  - add the kit's `CLAUDE.md` sections to an existing `CLAUDE.md`
  - don't touch an existing `.claude/settings.json`
- Don't rewrite the agents, commands or scripts. Only adapt `config/project.config.json` to this repo. If something truly doesn't fit this repo, tell me what and why before changing kit files.
- Don't create `.env` with real secrets. Create it from `.env.example` and tell me which values to fill in (`STAGING_URL`, etc.).
- Work on a new local branch (e.g. `chore/qa-agent-kit`), commit when done, and do not push.

## Verify, then report back
1. `npm install`
2. `node scripts/doctor.js`: every check should be ok except the optional ones.
3. `node scripts/discover.js` and `node scripts/inventory.js stats`: confirm the manual case and automation test counts look right for this repo, and that none of the kit's own files are counted as tests.
4. Show me the diff summary, what you changed in the config, and anything I still need to do, such as connecting the Atlassian / Google Drive connectors or filling in `.env`.

Remind me at the end to restart Claude Code in this repo so it loads the new agents and slash commands. After that I'll test with `/qa-discover`, then `npm run qa:ui`.
````

## Step 3: After the session finishes

1. **Review its findings and answer its questions.** Check whether it treated the repo as the test repo (`local_path: "."`) or set up a separate test repo.
2. **Fill in `.env`.** Set at least `STAGING_URL`, plus test credentials or `GITHUB_TOKEN` if needed.
3. **Restart Claude Code** in the main repo so the new agents and `/qa-*` commands load.
4. **Connect the connectors** in Claude Code if you use them: Atlassian for Jira/Confluence, and Google Drive for Sheets.
5. **Smoke test:** run `/qa-discover`, then start the panel with `npm run qa:ui` and try **Analyze only** on a small feature.
6. **Push the install branch yourself** when you're happy with it. The session will not push.

## What to expect from the session

| It should | It should not |
|---|---|
| Inspect the repo and report before copying | Overwrite an existing `CLAUDE.md`, `.gitignore`, `package.json` or `.claude/settings.json` |
| Ask when the repo layout is unclear | Add `"type": "module"` to the root `package.json` |
| Adapt only `config/project.config.json` | Rewrite the agents, commands or scripts without asking |
| Commit on a new local branch | Push, or put real secrets in any file |
| Run `doctor` and `discover` and show the counts | Count the kit's own files as tests |
