#!/usr/bin/env bash
# Drops all data, re-runs migrations and reloads the original seed data.
source "$(dirname "$0")/lib.sh"
require_docker
backend_running || fail "The backend is not running. Run 'make start' first."

info "Resetting the database to the original seed data..."
docker compose exec -T backend python -m app.cli reset-db --yes 2>&1 | grep -v '"level"'
ok "Database reset complete."
