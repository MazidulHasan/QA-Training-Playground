#!/usr/bin/env bash
# Replaces the training database with a dump made by `make backup`.
#   make restore FILE=backups/qa_playground-20260101-020000.dump   (asks for confirmation)
#   make restore FILE=... FORCE=1                                   (no question, for scripts)
# A safety backup of the current data is taken first. The backend and MCP server are stopped
# while the database is dropped and recreated, then started again.
# The database roles (qa_app, qa_sql_practice, qa_readonly) must already exist; they do on any
# installation started with `make start`/`make deploy`.
source "$(dirname "$0")/lib.sh"
require_docker

file="${1:-${FILE:-}}"
[[ -n "$file" ]] || fail "Usage: make restore FILE=backups/<file>.dump  (list them with: ls backups)"
[[ -f "$file" ]] || fail "Backup file not found: $file"
[[ -n "$(docker compose ps --status running -q postgres 2>/dev/null)" ]] \
  || fail "PostgreSQL is not running. Run 'make start' first."
docker compose exec -T postgres pg_restore --list <"$file" >/dev/null 2>&1 \
  || fail "$file is not a pg_dump custom-format archive."

db="$(env_value POSTGRES_DB qa_playground)"
if [[ "${FORCE:-0}" != "1" ]]; then
  warn "This REPLACES every row in database '${db}' with the contents of ${file}."
  read -r -p "Type RESTORE to continue: " answer
  [[ "$answer" == "RESTORE" ]] || fail "Cancelled."
fi

info "Taking a safety backup of the current data first..."
bash ./scripts/backup-db.sh

info "Stopping the services that use the database..."
docker compose stop backend mcp-server >/dev/null

restart_services() {
  info "Starting the backend and MCP server..."
  docker compose up -d --wait --wait-timeout 180 backend mcp-server frontend >/dev/null \
    || fail "Services did not become healthy. See 'make logs SERVICE=backend'."
}

info "Restoring ${file} into '${db}'..."
# Drop and recreate from the archive (--create): owner, grants and data come back exactly.
if ! docker compose exec -T postgres sh -c '
    set -e
    dropdb --username "$POSTGRES_USER" --force --if-exists "$POSTGRES_DB"
    pg_restore --username "$POSTGRES_USER" --dbname postgres --create --exit-on-error
  ' <"$file"; then
  warn "Restore failed. The safety backup is the newest file in backups/."
  restart_services
  fail "Restore failed."
fi

restart_services
ok "Database restored from ${file}."
