#!/usr/bin/env bash
# Dumps the training database to backups/<database>-<UTC timestamp>.dump (pg_dump custom
# format) and keeps the newest BACKUP_KEEP dumps. Safe while the application is running.
# Restore with: make restore FILE=backups/<file>.dump
source "$(dirname "$0")/lib.sh"
require_docker
[[ -n "$(docker compose ps --status running -q postgres 2>/dev/null)" ]] \
  || fail "PostgreSQL is not running. Run 'make start' first."

backup_dir="${BACKUP_DIR:-backups}"
db="$(env_value POSTGRES_DB qa_playground)"
keep="$(env_value BACKUP_KEEP 14)"
[[ "$keep" =~ ^[1-9][0-9]*$ ]] || fail "BACKUP_KEEP must be a positive number (got '$keep')."

mkdir -p "$backup_dir"
chmod 700 "$backup_dir"
file="${backup_dir}/${db}-$(date -u +%Y%m%d-%H%M%S).dump"

info "Backing up database '${db}' to ${file}..."
# --create stores the database owner and its CONNECT grants, so a restore recreates them.
if ! docker compose exec -T postgres sh -c \
  'pg_dump --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --format=custom --create' \
  >"${file}.partial"; then
  rm -f "${file}.partial"
  fail "pg_dump failed. See 'make logs SERVICE=postgres'."
fi
mv "${file}.partial" "$file"
# The dump contains password hashes and tokens.
chmod 600 "$file"
ok "Backup written: ${file} ($(du -h "$file" | cut -f1))"

mapfile -t old < <(ls -1t "${backup_dir}/${db}"-*.dump 2>/dev/null | tail -n +"$((keep + 1))")
if ((${#old[@]} > 0)); then
  rm -f -- "${old[@]}"
  info "Removed ${#old[@]} old backup(s) (BACKUP_KEEP=${keep})."
fi
