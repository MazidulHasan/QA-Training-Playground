#!/usr/bin/env bash
# Builds images if needed, starts every service and waits until all are healthy.
source "$(dirname "$0")/lib.sh"
require_docker
./scripts/ensure-env.sh

info "Starting QA Automation Training Playground..."
docker compose up -d --build --wait --wait-timeout 300 || {
  warn "Not all services became healthy. Recent logs:"
  docker compose logs --tail=40
  fail "Start-up failed. See docs/DOCKER_SETUP.md#troubleshooting."
}

frontend_port="$(env_value FRONTEND_PORT 8080)"
backend_port="$(env_value BACKEND_PORT 8000)"
mcp_port="$(env_value MCP_PORT 8765)"
ok "All services are up."

if [[ "$(env_value COMPOSE_FILE)" == *docker-compose.prod.yml* ]]; then
  domain="$(env_value DOMAIN)"
  https_port="$(env_value HTTPS_PORT 443)"
  base="https://${domain}$([[ "$https_port" == "443" ]] || printf ':%s' "$https_port")"
  mcp_line="only through an SSH tunnel: ssh -L ${mcp_port}:127.0.0.1:${mcp_port} <user>@<server>"
  [[ "$(env_value MCP_PUBLIC false)" == "true" ]] && mcp_line="${base}/mcp   (make mcp-info for tokens)"
  cat <<MSG

  Storefront & UI   ${base}
  Swagger UI        ${base}/docs
  REST API base     ${base}/api/v1
  MCP (AI agents)   ${mcp_line}

  Passwords are in .env (DEMO_USER_PASSWORD for personas, ADMIN_PASSWORD for admin_user).
  The first HTTPS request can take a few seconds while the certificate is issued.

MSG
  exit 0
fi

cat <<MSG

  Storefront & UI   http://localhost:${frontend_port}
  Swagger UI        http://localhost:${frontend_port}/docs   (also http://localhost:${backend_port}/docs)
  REST API base     http://localhost:${backend_port}/api/v1
  MCP (AI agents)   http://localhost:${mcp_port}/mcp      (make mcp-info for tokens and setup)

  Demo login        standard_user / $(env_value DEMO_USER_PASSWORD)
  Admin login       admin_user / $(env_value ADMIN_PASSWORD)

MSG
