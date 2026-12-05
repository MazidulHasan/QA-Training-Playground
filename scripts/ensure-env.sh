#!/usr/bin/env bash
# Creates .env from .env.example on first run, replacing every "__GENERATE__"
# placeholder with its own random secret.
# On later runs it only ADDS keys that a newer .env.example introduced (for example the
# MCP tokens added in Phase 5), with freshly generated secrets. Existing values are never changed.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT_DIR/.env"
EXAMPLE_FILE="$ROOT_DIR/.env.example"

random_secret() {
  # 32 random bytes as hex; works without openssl.
  head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'
}

fill_secrets() {
  local line="$1"
  while [[ "$line" == *"__GENERATE__"* ]]; do
    line="${line/__GENERATE__/$(random_secret)}"
  done
  printf '%s\n' "$line"
}

if [[ ! -f "$ENV_FILE" ]]; then
  tmp_file="$(mktemp)"
  while IFS= read -r line || [[ -n "$line" ]]; do
    fill_secrets "${line%$'\r'}" >>"$tmp_file"
  done <"$EXAMPLE_FILE"
  mv "$tmp_file" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  echo "Created .env with freshly generated secrets."
  exit 0
fi

added=()
while IFS= read -r line || [[ -n "$line" ]]; do
  line="${line%$'\r'}"
  [[ "$line" =~ ^([A-Z][A-Z0-9_]*)= ]] || continue
  key="${BASH_REMATCH[1]}"
  if ! grep -qE "^${key}=" "$ENV_FILE"; then
    [[ ${#added[@]} -eq 0 && -n "$(tail -c1 "$ENV_FILE")" ]] && printf '\n' >>"$ENV_FILE"
    fill_secrets "$line" >>"$ENV_FILE"
    added+=("$key")
  fi
done <"$EXAMPLE_FILE"

if [[ ${#added[@]} -gt 0 ]]; then
  echo "Added new settings to .env: ${added[*]}"
fi
