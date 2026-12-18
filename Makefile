# QA Automation Training Playground: command interface.
# Run `make help` to list commands. Full reference: docs/CLI_COMMANDS.md

SHELL := /bin/bash
.DEFAULT_GOAL := help
COMPOSE := docker compose

# Optional parameters
SERVICE ?=
KEY ?=
VALUE ?=
DELAY ?=
FAILURE_RATE ?=
TIMEOUT_RATE ?=
SEED ?=
ENDPOINT ?=
RATE ?=
DEFECTS ?=
PROFILE ?=
NAME ?=
OFFSET ?=
BRANCH ?=
FILE ?=

# Runs a backend management command in the running backend container.
BACKEND_CLI := $(COMPOSE) exec -T backend python -m app.cli

.PHONY: help env start stop restart status logs reset-db clean build test-backend psql psql-practice \
	sql-on sql-off settings setting behaviour profile profile-normal profile-slow profile-unstable \
	profile-broken profile-clean slow-on slow-off api-slow chaos-on chaos-off api-fail broken-on broken-off \
	personas-on personas-off test-mcp test-all mcp-info mcp-logs automation-install test-e2e test-api test-ui coverage coverage-dashboard coverage-dashboard-v2 \
	test-postman fixtures fixtures-check backup restore env-prod deploy worktree

help: ## Show this help
	@printf "\nQA Automation Training Playground\n\nUsage: make <command> [PARAM=value]\n\n"
	@grep -hE '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'
	@printf "\nExamples:\n  make logs SERVICE=backend\n  make setting KEY=sql_practice.read_only VALUE=true\n  make slow-on DELAY=2000\n  make api-slow ENDPOINT=/api/v1/products DELAY=3000\n  make chaos-on FAILURE_RATE=20\n  make profile PROFILE=clean\n  make clean FORCE=1\n  make restore FILE=backups/qa_playground-20260101-020000.dump\n\n"

env: ## Create .env with generated secrets (if missing)
	@./scripts/ensure-env.sh

start: ## Build (if needed) and start all services, then wait until healthy
	@./scripts/start.sh

stop: ## Stop all services (database data is kept)
	@$(COMPOSE) down

restart: ## Restart all services
	@$(COMPOSE) down
	@./scripts/start.sh

status: ## Show service state and health checks
	@./scripts/status.sh

logs: ## Follow logs (all services, or SERVICE=backend|frontend|postgres)
	@$(COMPOSE) logs -f --tail=100 $(SERVICE)

reset-db: ## Recreate the database and load the original seed data
	@./scripts/reset-db.sh

clean: ## Stop services and DELETE local volumes (asks for confirmation; FORCE=1 skips)
	@./scripts/clean.sh

backup: ## Dump the database to backups/ (keeps the newest BACKUP_KEEP dumps)
	@bash ./scripts/backup-db.sh

restore: ## Replace the database with a dump: make restore FILE=backups/<file>.dump [FORCE=1]
	@FILE="$(FILE)" bash ./scripts/restore-db.sh

worktree: ## Run another branch side by side: make worktree NAME=promotions OFFSET=1 BRANCH=feature/R1.1-promotions
	@if [ -z "$(NAME)" ] || [ -z "$(OFFSET)" ] || [ -z "$(BRANCH)" ]; then echo "Usage: make worktree NAME=<name> OFFSET=<1-99> BRANCH=<branch>"; exit 2; fi
	@./scripts/worktree-env.sh "$(NAME)" "$(OFFSET)" "$(BRANCH)"

env-prod: ## VPS: create .env from .env.production.example (then edit DOMAIN and ACME_EMAIL)
	@if [ -f .env ]; then echo ".env already exists; edit it, or move it away first."; exit 1; fi
	@ENV_TEMPLATE=production bash ./scripts/ensure-env.sh

deploy: ## VPS: check .env, then build and start everything behind Caddy with HTTPS
	@bash ./scripts/deploy.sh

sql-on: ## Enable the SQL Practice section (UI and API)
	@$(BACKEND_CLI) feature sql-practice on

sql-off: ## Disable the SQL Practice section (UI hidden, API returns 403 FEATURE_DISABLED)
	@$(BACKEND_CLI) feature sql-practice off

settings: ## List runtime settings and feature flags
	@$(BACKEND_CLI) settings

setting: ## Change one setting: make setting KEY=sql_practice.max_rows VALUE=200
	@if [ -z "$(KEY)" ] || [ -z "$(VALUE)" ]; then echo "Usage: make setting KEY=<key> VALUE=<json value>"; exit 2; fi
	@$(BACKEND_CLI) set-setting '$(KEY)' '$(VALUE)'

# --- Behaviour Controller (same rules as Admin > Behaviour; applied within 1 second) ---
behaviour: ## Show the behaviour mode and simulation settings
	@$(BACKEND_CLI) behaviour

profile: ## Apply a profile: make profile PROFILE=normal|slow|unstable|broken|clean
	@if [ -z "$(PROFILE)" ]; then echo "Usage: make profile PROFILE=normal|slow|unstable|broken|clean"; exit 2; fi
	@$(BACKEND_CLI) profile '$(PROFILE)' $(if $(DELAY),--delay $(DELAY)) $(if $(FAILURE_RATE),--failure-rate $(FAILURE_RATE))

profile-normal: ## Profile: no simulation, persona behaviours on
	@$(BACKEND_CLI) profile normal

profile-slow: ## Profile: every API response delayed (DELAY=1500 by default)
	@$(BACKEND_CLI) profile slow $(if $(DELAY),--delay $(DELAY))

profile-unstable: ## Profile: intermittent 500s and timeouts (FAILURE_RATE=20 by default)
	@$(BACKEND_CLI) profile unstable $(if $(FAILURE_RATE),--failure-rate $(FAILURE_RATE))

profile-broken: ## Profile: every intentional defect on
	@$(BACKEND_CLI) profile broken

profile-clean: ## Profile: no simulation, persona behaviours off (repeatable automation)
	@$(BACKEND_CLI) profile clean

slow-on: ## Delay every API response: make slow-on [DELAY=2000]
	@$(BACKEND_CLI) slow on $(if $(DELAY),--delay $(DELAY))

slow-off: ## Remove all latency (global, API, database and per-endpoint)
	@$(BACKEND_CLI) slow off

api-slow: ## Delay one endpoint: make api-slow ENDPOINT=/api/v1/products DELAY=3000 (0 removes)
	@if [ -z "$(ENDPOINT)" ] || [ -z "$(DELAY)" ]; then echo "Usage: make api-slow ENDPOINT=/api/v1/products DELAY=3000"; exit 2; fi
	@$(BACKEND_CLI) api-slow '$(ENDPOINT)' $(DELAY)

chaos-on: ## Intermittent failures: make chaos-on [FAILURE_RATE=20] [TIMEOUT_RATE=5] [SEED=42]
	@$(BACKEND_CLI) chaos on $(if $(FAILURE_RATE),--failure-rate $(FAILURE_RATE)) $(if $(TIMEOUT_RATE),--timeout-rate $(TIMEOUT_RATE)) $(if $(SEED),--seed $(SEED))

chaos-off: ## Stop all failure injection (global and per-endpoint)
	@$(BACKEND_CLI) chaos off

api-fail: ## Fail one endpoint: make api-fail ENDPOINT=/api/v1/checkout RATE=50 (0 removes)
	@if [ -z "$(ENDPOINT)" ] || [ -z "$(RATE)" ]; then echo "Usage: make api-fail ENDPOINT=/api/v1/checkout RATE=50"; exit 2; fi
	@$(BACKEND_CLI) api-fail '$(ENDPOINT)' $(RATE)

broken-on: ## Intentional defects: make broken-on [DEFECTS=cart_tax_miscalculated,ui_price_rounding]
	@$(BACKEND_CLI) broken on $(if $(DEFECTS),--defects '$(DEFECTS)')

broken-off: ## Switch every intentional defect off
	@$(BACKEND_CLI) broken off

personas-on: ## Persona behaviours on (problem_user, error_user, ...)
	@$(BACKEND_CLI) personas on

personas-off: ## Persona behaviours off: every persona behaves like standard_user
	@$(BACKEND_CLI) personas off

build: env ## Rebuild the Docker images without starting them
	@$(COMPOSE) build

test-backend: ## Run the backend test-suite inside the backend container
	@$(COMPOSE) exec -T backend python -m pytest -q -p no:cacheprovider

test-mcp: ## Run the MCP server test-suite inside the mcp-server container (needs running services)
	@$(COMPOSE) exec -T mcp-server python -m pytest -q -p no:cacheprovider

# --- Test automation examples (automation/, needs Node.js 20+ on the host) -------------------
automation-install: ## Install the Playwright/Newman example suite and Chromium
	@cd automation && npm ci && npx playwright install chromium

test-e2e: ## Playwright: API, UI and behaviour suites (resets the database first; RESET_DB=false skips)
	@cd automation && npx playwright test

test-api: ## Playwright API + database tests only
	@cd automation && npx playwright test --project=api

test-ui: ## Playwright browser tests only
	@cd automation && npx playwright test --project=ui

test-postman: ## Run the Postman collection with Newman
	@cd automation && npm run postman

coverage: ## Automation coverage of the manual test cases, per module (MIN=40 fails below 40 %)
	@cd automation && node coverage/report.js $(if $(MIN),--min $(MIN))

coverage-dashboard: ## Automation coverage dashboard at http://localhost:4400 (COVERAGE_PORT to change)
	@cd automation && node coverage/server.js

coverage-dashboard-v2: ## Coverage dashboard v2 + QA agent at http://localhost:4401 (needs npm install in the repo root)
	@node automation/coverage/server-v2.js

fixtures: ## Regenerate automation/fixtures/seed-data.json from the seed (uses the *_test database)
	@$(COMPOSE) exec -T backend python -m app.cli export-fixtures > automation/fixtures/seed-data.json
	@echo "Updated automation/fixtures/seed-data.json"

fixtures-check: ## Fail if seed-data.json no longer matches the seed
	@$(COMPOSE) exec -T backend python -m app.cli export-fixtures | diff -u automation/fixtures/seed-data.json - 		&& echo "Seed fixtures are up to date."

test-all: test-backend test-mcp fixtures-check test-e2e test-postman ## Run every test-suite

mcp-info: ## Show the MCP endpoint, tokens and ready-to-paste client commands
	@bash ./scripts/mcp-info.sh

mcp-logs: ## Follow the MCP server log (tool calls, roles, rejected requests)
	@$(COMPOSE) logs -f --tail=100 mcp-server

psql: ## Open psql as the application role
	@$(COMPOSE) exec postgres sh -c 'psql -U "$$APP_DB_USER" -d "$$POSTGRES_DB"'

psql-practice: ## Open psql as the restricted SQL-practice role
	@$(COMPOSE) exec postgres sh -c 'psql -U "$$SQL_PRACTICE_DB_USER" -d "$$POSTGRES_DB"'
