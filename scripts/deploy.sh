#!/usr/bin/env bash
# Production deployment on a VPS: checks .env, then builds and starts the stack behind Caddy.
#   make env-prod   # once: create .env from .env.production.example, then edit DOMAIN/ACME_EMAIL
#   make deploy     # first deployment and every update (after `git pull`)
# Guide: docs/DEPLOYMENT.md
source "$(dirname "$0")/lib.sh"
require_docker

[[ -f .env ]] || fail "No .env yet. Run 'make env-prod', edit DOMAIN and ACME_EMAIL, then 'make deploy'."

problems=()
domain="$(env_value DOMAIN)"
email="$(env_value ACME_EMAIL)"
environment="$(env_value ENVIRONMENT local)"

[[ "$(env_value COMPOSE_FILE)" == *docker-compose.prod.yml* ]] \
  || problems+=("COMPOSE_FILE does not include docker-compose.prod.yml (create .env with 'make env-prod').")
[[ -n "$domain" && "$domain" != *example.com && "$domain" != *example.org ]] \
  || problems+=("DOMAIN is not set to your own host name (now: '${domain}').")
[[ "$domain" != http* && "$domain" != */* ]] \
  || problems+=("DOMAIN must be a bare host name such as playground.mydomain.com, without http:// or a path.")
[[ -n "$email" && "$email" != *@example.com ]] \
  || problems+=("ACME_EMAIL is not set to a real address (Let's Encrypt needs it).")
[[ "$environment" == "training" || "$environment" == "production" ]] \
  || problems+=("ENVIRONMENT must be 'training' or 'production' on a server (now: '${environment}').")
[[ "$(env_value ADMIN_PASSWORD)" != "Admin@123" ]] \
  || problems+=("ADMIN_PASSWORD is still the public default 'Admin@123'.")
[[ "$(env_value DEMO_USER_PASSWORD)" != "Playground@123" ]] \
  || problems+=("DEMO_USER_PASSWORD is still the public default 'Playground@123'.")
if grep -qE '__GENERATE(_PASSWORD)?__' .env; then
  problems+=("Some values in .env are still '__GENERATE__' placeholders.")
fi

if ((${#problems[@]} > 0)); then
  for problem in "${problems[@]}"; do warn "$problem"; done
  fail "Fix .env and run 'make deploy' again."
fi
[[ "$(env_value SHOW_DEMO_CREDENTIALS true)" == "false" ]] \
  || warn "SHOW_DEMO_CREDENTIALS=true: anyone can read the persona and admin passwords on the login page."
[[ "$(env_value MCP_PUBLIC false)" == "false" ]] \
  || warn "MCP_PUBLIC=true: https://${domain}/mcp is reachable from the internet (bearer token required)."

info "Deploying to https://${domain} (ENVIRONMENT=${environment})..."
./scripts/start.sh
