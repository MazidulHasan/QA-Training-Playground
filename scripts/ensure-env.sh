#!/usr/bin/env bash
# Creates .env from .env.example on first run, replacing every "__GENERATE__"
# placeholder with its own random secret. An existing .env is never modified.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT_DIR/.env"
EXAMPLE_FILE="$ROOT_DIR/.env.example"

if [[ -f "$ENV_FILE" ]]; then
  exit 0
fi

random_secret() {
  # 32 random bytes as hex; works without openssl.
  head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'
}

tmp_file="$(mktemp)"
while IFS= read -r line || [[ -n "$line" ]]; do
  while [[ "$line" == *"__GENERATE__"* ]]; do
    line="${line/__GENERATE__/$(random_secret)}"
  done
  printf '%s\n' "$line" >>"$tmp_file"
done <"$EXAMPLE_FILE"

mv "$tmp_file" "$ENV_FILE"
chmod 600 "$ENV_FILE"
echo "Created .env with freshly generated secrets."
