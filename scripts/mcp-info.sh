#!/usr/bin/env bash
# Prints the MCP endpoint, the two access tokens and ready-to-paste client commands.
# The tokens are secrets: do not share them or commit them anywhere.
source "$(dirname "$0")/lib.sh"

[[ -f .env ]] || fail "No .env yet. Run 'make start' first."
port="$(env_value MCP_PORT 8765)"
read_token="$(env_value MCP_READ_TOKEN)"
admin_token="$(env_value MCP_ADMIN_TOKEN)"
[[ -n "$read_token" && -n "$admin_token" ]] || fail "MCP tokens missing from .env. Run 'make env'."
url="http://localhost:${port}/mcp"

cat <<MSG

${BOLD}QA Playground MCP server${RESET}
  Endpoint (Streamable HTTP)   ${url}
  Health                       http://localhost:${port}/healthz
  Read-only token              ${read_token}
  Admin token                  ${admin_token}

${BOLD}Claude Code${RESET} (read-only: inspect the database and the application)
  claude mcp add --transport http qa-playground ${url} --header "Authorization: Bearer ${read_token}"

${BOLD}Claude Code${RESET} (admin: also feature flags, slow/chaos modes and database reset)
  claude mcp add --transport http qa-playground-admin ${url} --header "Authorization: Bearer ${admin_token}"

${BOLD}Any client over stdio${RESET} (run from this folder; role from MCP_STDIO_ROLE, default reader)
  docker compose exec -T mcp-server python -m qa_mcp --transport stdio

More clients and example files: docs/MCP_SETUP.md and docs/mcp-examples/
MSG
