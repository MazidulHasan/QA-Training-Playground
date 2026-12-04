# QA Automation Training Playground: command interface.
# Run `make help` to list commands. Full reference: docs/CLI_COMMANDS.md

SHELL := /bin/bash
.DEFAULT_GOAL := help
COMPOSE := docker compose

# Optional parameters
SERVICE ?=
KEY ?=
VALUE ?=

# Runs a backend management command in the running backend container.
BACKEND_CLI := $(COMPOSE) exec -T backend python -m app.cli

.PHONY: help env start stop restart status logs reset-db clean build test-backend psql psql-practice \
	sql-on sql-off settings setting

help: ## Show this help
	@printf "\nQA Automation Training Playground\n\nUsage: make <command> [PARAM=value]\n\n"
	@grep -hE '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'
	@printf "\nExamples:\n  make logs SERVICE=backend\n  make setting KEY=sql_practice.read_only VALUE=true\n  make clean FORCE=1\n\n"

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

sql-on: ## Enable the SQL Practice section (UI and API)
	@$(BACKEND_CLI) feature sql-practice on

sql-off: ## Disable the SQL Practice section (UI hidden, API returns 403 FEATURE_DISABLED)
	@$(BACKEND_CLI) feature sql-practice off

settings: ## List runtime settings and feature flags
	@$(BACKEND_CLI) settings

setting: ## Change one setting: make setting KEY=sql_practice.max_rows VALUE=200
	@if [ -z "$(KEY)" ] || [ -z "$(VALUE)" ]; then echo "Usage: make setting KEY=<key> VALUE=<json value>"; exit 2; fi
	@$(BACKEND_CLI) set-setting '$(KEY)' '$(VALUE)'

build: env ## Rebuild the Docker images without starting them
	@$(COMPOSE) build

test-backend: ## Run the backend test-suite inside the backend container
	@$(COMPOSE) exec -T backend python -m pytest -q -p no:cacheprovider

psql: ## Open psql as the application role
	@$(COMPOSE) exec postgres sh -c 'psql -U "$$APP_DB_USER" -d "$$POSTGRES_DB"'

psql-practice: ## Open psql as the restricted SQL-practice role
	@$(COMPOSE) exec postgres sh -c 'psql -U "$$SQL_PRACTICE_DB_USER" -d "$$POSTGRES_DB"'
