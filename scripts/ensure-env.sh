#!/usr/bin/env bash
# Creates .env from a template on first run, replacing every "__GENERATE__" placeholder with
# its own random secret and every "__GENERATE_PASSWORD__" with a short, shareable password.
# On later runs it only ADDS keys that a newer template introduced (for example the MCP
# tokens added in Phase 5), with freshly generated secrets. Existing values are never changed.
#
# Template: .env.example (local), or .env.production.example when ENV_TEMPLATE=production
# (`make env-prod`) or when the existing .env already uses the production overlay.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT_DIR/.env"
EXAMPLE_FILE="$ROOT_DIR/.env.example"
if [[ "${ENV_TEMPLATE:-}" == "production" ]] \
  || { [[ -f "$ENV_FILE" ]] && grep -qE '^COMPOSE_FILE=.*docker-compose\.prod\.yml' "$ENV_FILE"; }; then
  EXAMPLE_FILE="$ROOT_DIR/.env.production.example"
fi

random_secret() {
  # 32 random bytes as hex; works without openssl.
  head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'
}

random_password() {
  # Shareable password, e.g. "Qa-3f9c-a1d0-42": letters and digits, as the API requires.
  local hex
  hex="$(head -c 4 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  printf 'Qa-%s-%s-%02d' "${hex:0:4}" "${hex:4:4}" "$(($(od -An -tu1 -N1 /dev/urandom) % 90 + 10))"
}

fill_secrets() {
  local line="$1"
  while [[ "$line" == *"__GENERATE_PASSWORD__"* ]]; do
    line="${line/__GENERATE_PASSWORD__/$(random_password)}"
  done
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
  echo "Created .env from $(basename "$EXAMPLE_FILE") with freshly generated secrets."
  exit 0
fi

added=()
templates=("$EXAMPLE_FILE")
# A production .env also picks up keys that so far only exist in the local template.
if [[ "$EXAMPLE_FILE" != "$ROOT_DIR/.env.example" ]]; then
  templates+=("$ROOT_DIR/.env.example")
fi
while IFS= read -r line || [[ -n "$line" ]]; do
  line="${line%$'\r'}"
  [[ "$line" =~ ^([A-Z][A-Z0-9_]*)= ]] || continue
  key="${BASH_REMATCH[1]}"
  if ! grep -qE "^${key}=" "$ENV_FILE"; then
    [[ ${#added[@]} -eq 0 && -n "$(tail -c1 "$ENV_FILE")" ]] && printf '\n' >>"$ENV_FILE"
    fill_secrets "$line" >>"$ENV_FILE"
    added+=("$key")
  fi
done < <(cat "${templates[@]}")

if [[ ${#added[@]} -gt 0 ]]; then
  echo "Added new settings to .env: ${added[*]}"
fi
