#!/usr/bin/env bash
# Creates a second working folder (git worktree) for a branch and gives it its own
# environment, so it can run next to the main checkout:
#
#   ./scripts/worktree-env.sh <name> <offset> <branch>
#   ./scripts/worktree-env.sh promotions 1 feature/R1.1-promotions
#
#   folder    ../<this folder>-<name>
#   project   COMPOSE_PROJECT_NAME=qa-pg-<name>   (own containers, network and database volume)
#   ports     frontend 8080+offset, API 8000+offset, MCP 8765+offset
#   secrets   freshly generated (never copied from this checkout)
#
# Running it again for an existing worktree only rewrites those settings in its .env.
# Start the environment afterwards with: cd ../<folder> && ./scripts/start.sh
# See docs/PARALLEL_ENVIRONMENTS.md.
source "$(dirname "$0")/lib.sh"

usage() {
  echo "Usage: $0 <name> <offset 1-99> <branch>"
  echo "  e.g. $0 promotions 1 feature/R1.1-promotions"
  exit 2
}

[[ $# -eq 3 ]] || usage
name="$1" offset="$2" branch="$3"
[[ "$name" =~ ^[a-z0-9][a-z0-9-]{0,30}$ ]] || fail "Name must be lower-case letters, digits or '-' (got '$name')."
[[ "$offset" =~ ^[0-9]{1,2}$ ]] || fail "Offset must be a number from 1 to 99 (0 is the main checkout)."
offset=$((10#$offset))
((offset >= 1)) || fail "Offset must be a number from 1 to 99 (0 is the main checkout)."

git rev-parse --verify --quiet "refs/heads/$branch" >/dev/null \
  || fail "Branch '$branch' does not exist. Create it first: git branch $branch main"

target="$(dirname "$ROOT_DIR")/$(basename "$ROOT_DIR")-$name"
frontend_port=$((8080 + offset))
backend_port=$((8000 + offset))
mcp_port=$((8765 + offset))

# Refuse an offset that another checkout's .env already uses. Worktrees are matched by
# branch, not path: git and Git Bash spell Windows paths differently (D:/x vs /d/x).
wt_path=""
while IFS= read -r line; do
  case "$line" in
    "worktree "*) wt_path="${line#worktree }" ;;
    "branch refs/heads/$branch") wt_path="" ;;
    "")
      if [[ -n "$wt_path" && -f "$wt_path/.env" ]] \
        && grep -qE "^FRONTEND_PORT=${frontend_port}[[:space:]]*$" "$wt_path/.env"; then
        fail "Port ${frontend_port} is already used by $wt_path. Choose another offset."
      fi
      wt_path="" ;;
  esac
done < <(git worktree list --porcelain; echo)

if [[ -d "$target" ]]; then
  current="$(git -C "$target" rev-parse --abbrev-ref HEAD 2>/dev/null || true)"
  [[ "$current" == "$branch" ]] || fail "$target already exists and is not a worktree of '$branch' (it is on '${current:-?}')."
  info "Worktree $target already exists; updating its .env only."
else
  info "Creating worktree $target for $branch..."
  git worktree add "$target" "$branch"
fi

# Creates .env from the branch's own .env.example with new secrets (or adds missing keys).
(cd "$target" && ./scripts/ensure-env.sh)

set_env() {
  local key="$1" value="$2" file="$target/.env" tmp
  tmp="$(mktemp)"
  awk -v k="$key" -v v="$value" '
    BEGIN { done = 0 }
    $0 ~ "^" k "=" { if (!done) { print k "=" v; done = 1 }; next }
    { print }
    END { if (!done) print k "=" v }
  ' "$file" >"$tmp"
  cat "$tmp" >"$file" && rm -f "$tmp"
}

set_env COMPOSE_PROJECT_NAME "qa-pg-$name"
set_env FRONTEND_PORT "$frontend_port"
set_env BACKEND_PORT "$backend_port"
set_env MCP_PORT "$mcp_port"
set_env CORS_ORIGINS "http://localhost:${frontend_port},http://127.0.0.1:${frontend_port}"

ok "Environment '$name' is ready in $target"
cat <<MSG

  Branch            $branch
  Compose project   qa-pg-$name
  Storefront & UI   http://localhost:${frontend_port}
  Swagger UI        http://localhost:${backend_port}/docs
  MCP (AI agents)   http://localhost:${mcp_port}/mcp

  Start it:  cd "$target" && ./scripts/start.sh
  Stop it:   cd "$target" && docker compose down
  Remove it: (stop it first, then from this folder) git worktree remove "$target"

MSG
