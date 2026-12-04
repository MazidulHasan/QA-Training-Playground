#!/usr/bin/env bash
# Shared helpers for the Makefile scripts.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [[ -t 1 ]]; then
  BOLD=$'\e[1m'; GREEN=$'\e[32m'; YELLOW=$'\e[33m'; RED=$'\e[31m'; RESET=$'\e[0m'
else
  BOLD=""; GREEN=""; YELLOW=""; RED=""; RESET=""
fi

info()  { printf '%s\n' "${BOLD}==>${RESET} $*"; }
ok()    { printf '%s\n' "${GREEN}✔${RESET} $*"; }
warn()  { printf '%s\n' "${YELLOW}!${RESET} $*"; }
fail()  { printf '%s\n' "${RED}✘${RESET} $*" >&2; exit 1; }

require_docker() {
  command -v docker >/dev/null 2>&1 || fail "Docker is not installed. See docs/DOCKER_SETUP.md."
  docker compose version >/dev/null 2>&1 || fail "Docker Compose v2 is not available ('docker compose')."
  docker info >/dev/null 2>&1 || fail "Cannot talk to the Docker daemon. Is it running, and is your user in the 'docker' group?"
}

# Reads a value from .env (falls back to the given default).
env_value() {
  local key="$1" default="${2:-}" value=""
  if [[ -f .env ]]; then
    value="$(grep -E "^${key}=" .env | tail -n1 | cut -d= -f2- || true)"
  fi
  printf '%s' "${value:-$default}"
}

# HTTP GET that works with curl, wget or python3, printing the HTTP status code.
http_status() {
  local url="$1"
  if command -v curl >/dev/null 2>&1; then
    curl -s -o /dev/null -m 5 -w '%{http_code}' "$url" || printf '000'
  elif command -v wget >/dev/null 2>&1; then
    wget -q -T 5 --server-response -O /dev/null "$url" 2>&1 | awk '/HTTP\//{code=$2} END{print code ? code : "000"}'
  else
    python3 -c "import sys,urllib.request
try: print(urllib.request.urlopen(sys.argv[1], timeout=5).status)
except urllib.error.HTTPError as e: print(e.code)
except Exception: print('000')" "$url"
  fi
}

backend_running() {
  [[ -n "$(docker compose ps --status running -q backend 2>/dev/null)" ]]
}
