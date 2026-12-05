#!/usr/bin/env bash
# Shows container state and probes the health endpoints.
source "$(dirname "$0")/lib.sh"
require_docker

info "Containers"
docker compose ps --format 'table {{.Service}}\t{{.State}}\t{{.Status}}\t{{.Ports}}'
echo

frontend_port="$(env_value FRONTEND_PORT 8080)"
backend_port="$(env_value BACKEND_PORT 8000)"
mcp_port="$(env_value MCP_PORT 8765)"
info "Health checks"
check() {
  local label="$1" url="$2" code
  code="$(http_status "$url")"
  if [[ "$code" == "200" ]]; then ok "$label ($url)"; else warn "$label returned HTTP $code ($url)"; fi
}
check "Frontend      " "http://localhost:${frontend_port}/healthz"
check "Backend API   " "http://localhost:${backend_port}/api/v1/health"
check "DB + schema   " "http://localhost:${backend_port}/api/v1/health/ready"
check "Proxy → API   " "http://localhost:${frontend_port}/api/v1/health"
check "MCP server    " "http://localhost:${mcp_port}/healthz"

if backend_running; then
  echo
  info "Database"
  docker compose exec -T backend python -m app.cli status 2>/dev/null | grep -v '"level"' || warn "Could not read database status."
fi
