#!/usr/bin/env bash
# Stops all services and deletes local Docker volumes (ALL database data).
source "$(dirname "$0")/lib.sh"
require_docker

if [[ "${FORCE:-0}" != "1" ]]; then
  warn "This stops all services and permanently deletes the database volume."
  read -r -p "Type 'yes' to continue: " answer
  [[ "$answer" == "yes" ]] || { info "Cancelled."; exit 0; }
fi

docker compose down --volumes --remove-orphans
ok "Services stopped and volumes removed. Run 'make start' for a fresh environment."
