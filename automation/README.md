# Automation examples

Example test suites that run against the playground. They show how to test the same workflow
through the **UI**, the **API** and the **database**, and how to handle slow, failing and broken
conditions. Use them as a starting point; the application itself does not depend on them.

| Suite | Tool | Tests | Where |
|---|---|---|---|
| API + database | Playwright `request` | 58 | `tests/api/` |
| UI | Playwright + Chromium | 25 | `tests/ui/` |
| Behaviour (slow, chaos, broken, clean) | Playwright | 8 | `tests/behaviour/` |
| API collection | Postman / Newman | 29 requests, 88 assertions | `postman/` |

## Run

Prerequisites: the stack is running (`make start`) and Node.js 20+.

```bash
make automation-install   # once: npm ci + Chromium
make test-e2e             # all Playwright projects (about 35 s)
make test-api             # API + database only
make test-ui              # browser only
make test-postman         # the Postman collection through Newman
```

Or from this folder: `npx playwright test`, `npx playwright test --project=ui --headed`,
`npx playwright test -g "checkout"`, `npx playwright show-report`.

| Variable | Default | Meaning |
|---|---|---|
| `BASE_URL` | `http://localhost:8080` | Web app; the API is reached through it at `/api/v1`. |
| `ADMIN_PASSWORD` / `DEMO_USER_PASSWORD` | `Admin@123` / `Playground@123` | Must match the project `.env`. |
| `RESET_DB` | `true` | Global setup resets the database to the seed. `RESET_DB=false` keeps your data. |
| `CI` | | On CI: 2 workers, 1 retry, `test.only` forbidden, JUnit report in `test-results/junit.xml`. |

**Warning:** a normal run resets the training database (that is what makes it repeatable).
Use `RESET_DB=false` while you are exploring data by hand.

## How the suite stays deterministic

| Technique | Where |
|---|---|
| **Known start state.** Global setup resets the database and applies the `normal` behaviour profile. | `tests/support/global-setup.js` |
| **Seed fixtures, not magic numbers.** Ids, prices, stock and order numbers come from `fixtures/seed-data.json`, generated from the real seed (`make fixtures`). CI fails if the seed changes without regenerating it (`make fixtures-check`). | `tests/support/seed.js` |
| **Isolated data per test.** Every shopping test registers its own customer through the API, so tests can run in parallel. | `customer` fixture |
| **Fast setup through the API, assertions through the UI.** UI tests create carts and orders with API calls and sign in by putting tokens into `localStorage`; only the behaviour under test goes through the browser. | `loginAs` fixture |
| **Stable locators.** Only `data-testid` (configured as Playwright's test-id attribute) and business keys such as SKUs in test ids, never CSS classes or list positions. Status badges expose `data-status`. | `tests/pages/` |
| **Products chosen for their stock.** Purchases use high-stock items; stock-limit tests use items nobody buys. | `BUYABLE` in `seed.js` |
| **Web-first assertions instead of sleeps.** `expect(...).toBeVisible()`, `toHaveCount()`, `expect.poll`/`toPass`. | everywhere |
| **Global state is serialised.** Tests that switch the Behaviour Controller run in their own project, after the others, one at a time, and restore `normal` after each test. | `tests/behaviour/` |

## Layout

```
automation/
├── coverage/                   # automation-coverage dashboard + report (manual cases vs tagged tests)
├── fixtures/seed-data.json     # generated: users, products, categories, orders, test cards, store rules
├── playwright.config.js        # projects api → ui → behaviour
├── postman/                    # collection + local environment (Newman)
└── tests/
    ├── support/                # env, ApiClient, Db (SQL checks), seed helpers, fixtures, global setup
    ├── pages/                  # page objects: Login, Products, Cart, Checkout, Order, AdminProducts
    ├── api/                    # auth, catalog, cart-checkout, admin, database
    ├── ui/                     # login, catalog, shopping, admin, personas
    └── behaviour/              # slow, timeouts, chaos + retries, broken mode, clean profile
```

## Database checks without exposing the database

PostgreSQL is not reachable from the host. `tests/support/db.js` runs read-only SQL through the
SQL Practice API as `admin_user`, so a test can compare what the API said with what was stored:

```js
const row = await db.one(`SELECT status, grand_total FROM orders WHERE order_number = ${lit(order.order_number)}`);
expect(row.status).toBe("confirmed");
```

AI agents can do the same through the MCP server (`execute_read_query`, see `docs/MCP_SETUP.md`).

## Automation coverage dashboard

Shows how many of the 173 manual test cases in [`docs/manual-test-cases/`](../docs/manual-test-cases/)
are automated, overall and per module, for QA leads and managers.

```bash
make coverage-dashboard        # or: npm run coverage:dashboard  → http://localhost:4400
make coverage                  # the same figures as a table in the terminal
make coverage MIN=40           # exit 1 when overall coverage is below 40 % (for CI)
```

The page shows overall coverage, coverage of the cases that can be automated, coverage by priority and
by test layer (API, UI, Behaviour), and a bar per module against a target you can set. Select a module
to see each case with its automated tests and last-run result. The page also lists the high-priority
cases that still have no automation and any broken traceability links. **Refresh** rescans everything,
and **Export CSV** downloads the case-level view. It does not need the application stack.

**How a case counts as automated.** A Playwright test carries the case id as a tag:

```js
test("logout ends the session", { tag: ["@TC-AUTH-012", "@TC-AUTH-013"] }, async ({ page }) => { ... });
```

One test may cover several cases, and one case may be covered by several tests. The same tags select
tests: `npx playwright test --grep @TC-AUTH-012`. A case that is deliberately left manual goes in
[`coverage/manual-only.json`](coverage/manual-only.json) with a reason. The "last run" column comes from
`test-results/results.json`, which every Playwright run writes.

### Version 2: Refresh with the QA agent

```bash
npm install                    # once, in the repo root: the agent kit's packages
make coverage-dashboard-v2     # or: npm run coverage:v2  → http://localhost:4401
```

Version 2 is a copy of the dashboard above (which stays as it is) connected to the QA agent kit
(`.claude/agents`, `.claude/commands`, `scripts/*.js`, `config/project.config.json`; see
[`docs/QA-AGENT.md`](../docs/QA-AGENT.md)). Its **Refresh ▾** menu chooses what a refresh does:

| Choice | Runs | Writes |
|---|---|---|
| Recount coverage | instant, no AI | nothing |
| Rescan every test source | `/qa-discover` | agent data only (`data/`) |
| Measure a feature's coverage | `/qa-analyze` | agent data and the feature report (`output/`) |
| Coverage + generate missing manual cases | `/qa-run`, automation steps skipped | new cases in `docs/manual-test-cases/*.csv` (backed up first; nothing deleted) |
| Coverage + manual cases + automation | `/qa-run` | the above + Playwright tests committed on a local `qa-agent/<feature>` branch (never pushed) |
| Automate existing manual cases | `/qa-automate` | Playwright tests on the local `qa-agent/<feature>` branch |
| Recalculate a feature's report | `/qa-report` | agent data and the feature report |

An agent choice opens a window for the feature and its requirements: Jira issue keys, links
(Confluence, Jira, Google Docs/Sheets, web pages), documents (PDF, Word, images, Excel/CSV,
Markdown, HTML, JSON, text) and pasted text. Runs that change files ask for confirmation. Progress
streams into a side panel, and the coverage recounts when the run ends. The other pages are
**Feature coverage** (requirement coverage per feature, with its report), **Inputs & setup**
(add manual test files and requirement documents, setup checks) and **Agent runs** (history).
Modules and "Automate next" groups have an **Automate…** shortcut that fills in their case IDs.

Agent runs use the Claude Code CLI (`claude -p`) through the kit's server, which v2 starts on port
4322. Test runs read `.env.qa-agent` (copy it from `.env.qa-agent.example`), not the project `.env`.
The branch step of a run needs a clean working tree.

## Postman

Import `postman/qa-playground.postman_collection.json` and `postman/local.postman_environment.json`
into Postman and run the folders in order: later requests reuse ids saved by earlier ones
(register → log in → search → cart → idempotent checkout → replay → cancel → admin CRUD). Every
response is checked for `X-Request-ID` and the standard error body by a collection-level test.

## Scenarios

The full list of what is covered, and what is left as an exercise, is in
[docs/QA_TRAINING_SCENARIOS.md](../docs/QA_TRAINING_SCENARIOS.md).
