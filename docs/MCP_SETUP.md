# MCP server: connecting AI agents

The playground ships an [MCP](https://modelcontextprotocol.io) server, so AI agents such as
Claude Code can discover the database schema, run safe read-only queries, inspect the
application and, with the administrative token, switch training conditions.

It runs as its own container (`mcp-server`) next to the backend and starts with `make start`.

| | |
|---|---|
| Endpoint | `http://localhost:8765/mcp` (Streamable HTTP, bound to 127.0.0.1 only) |
| Health | `http://localhost:8765/healthz` (no token) |
| stdio | `docker compose exec -T mcp-server python -m qa_mcp --transport stdio` |
| SDK | Official Python MCP SDK 2.3 (`mcp`), in `mcp-server/` |

## 1. Get your tokens

Every HTTP request needs a bearer token. Two are generated into `.env` on first start:

| Token | Role | Can use |
|---|---|---|
| `MCP_READ_TOKEN` | reader | All database and application tools (read-only). |
| `MCP_ADMIN_TOKEN` | admin | Everything, including the administrative tools. |

```bash
make mcp-info     # prints the endpoint, both tokens and ready-to-paste commands
```

Existing installations get the new keys automatically: `make start` (or `make env`) adds any
missing key from `.env.example` to `.env` with a fresh secret and never changes existing values.
The tokens are secrets: keep them out of Git and chat messages. Give agents the **read** token
unless they really need to change the environment.

## 2. Connect a client

### Claude Code

```bash
# read-only
claude mcp add --transport http qa-playground http://localhost:8765/mcp \
  --header "Authorization: Bearer <MCP_READ_TOKEN>"

# administrative (separate entry, so you choose per session which one to enable)
claude mcp add --transport http qa-playground-admin http://localhost:8765/mcp \
  --header "Authorization: Bearer <MCP_ADMIN_TOKEN>"

claude mcp list          # shows the servers and whether they connect
```

Inside Claude Code, `/mcp` shows the connection and the tools. To share the configuration
with a team without sharing a token, put [`mcp-examples/claude-code.mcp.json`](mcp-examples/claude-code.mcp.json)
in the project as `.mcp.json`; it reads the token from the `QA_MCP_TOKEN` environment variable.

### Claude Desktop and other stdio clients

Clients that start a local process can use stdio through Docker. Copy
[`mcp-examples/claude-desktop-config.json`](mcp-examples/claude-desktop-config.json) into the
client's configuration and replace `C:/path/to/QA-Training-Playground` with the real path.
Over stdio there is no token: the role comes from `MCP_STDIO_ROLE` in `.env` (default
`reader`; set `admin` only on your own machine), because anyone who can run
`docker compose exec` already controls the containers.

If you start the stdio server from your own code, set the working directory to the project
folder and pass your environment through, otherwise `docker compose` cannot find the project
(the Python SDK's `StdioServerParameters` takes `cwd=` and `env=`).

### VS Code, Cursor and others

| Client | Example | Notes |
|---|---|---|
| VS Code (Copilot agent mode) | [`vscode-mcp.json`](mcp-examples/vscode-mcp.json) → `.vscode/mcp.json` | Prompts for the token once and stores it securely. |
| Cursor | [`cursor-mcp.json`](mcp-examples/cursor-mcp.json) → `.cursor/mcp.json` | Reads `QA_MCP_TOKEN` from the environment. |
| Your own code | [`python_client.py`](mcp-examples/python_client.py) | `QA_MCP_TOKEN=... python python_client.py` |
| MCP Inspector | `npx @modelcontextprotocol/inspector` | Transport *Streamable HTTP*, URL above, header `Authorization: Bearer <token>`. |

## 3. Tools

### Database (any token, read-only)

| Tool | What it returns |
|---|---|
| `list_tables` | Every readable table with its description and exact row count. |
| `get_database_schema` | All tables with columns (type, nullable, default, primary key) and all foreign keys, in one call. |
| `get_table_structure(table)` | Columns, constraints (PK, unique, check), indexes and foreign keys of one table. |
| `get_table_relationships(table?)` | Foreign keys as `from_table.from_columns → to_table.to_columns` with the `ON DELETE` rule. |
| `execute_read_query(sql, max_rows=100)` | Columns and rows of one read statement (`SELECT`, `WITH`, `VALUES`, `TABLE`, `EXPLAIN`, `SHOW`). |
| `get_user_by_email(email)` | Account, persona, roles, status, addresses and an order summary. Never passwords. |
| `get_order_details(order)` | Order (by `ORD-100001` or id) with customer, address, items, payments and returns. |
| `get_product_inventory(product?, low_stock_only=false)` | Stock, threshold, status and price by SKU, id or name. |

### Application (any token, read-only)

| Tool | What it returns |
|---|---|
| `get_application_state` | Health, behaviour mode with its full configuration, feature flags and record counts. |
| `get_api_endpoints(tag?, search?)` | Every REST operation from the live OpenAPI document: method, path, summary, group, `auth_required`. |
| `get_enabled_features` | Feature flags, SQL Practice limits, behaviour mode, persona switch. |
| `get_environment_configuration` | Environment, version, every runtime setting with its description, the MCP limits and the caller's role. |

### Administrative (admin token only)

| Tool | Effect |
|---|---|
| `enable_sql_playground` / `disable_sql_playground` | Feature flag `features.sql_practice_enabled`. |
| `enable_slow_mode(delay_ms=1500, endpoint?)` / `disable_slow_mode` | API latency, globally or for one path prefix. |
| `enable_chaos_mode(failure_rate=20, timeout_rate=0, seed?, endpoint?)` / `disable_chaos_mode` | Injected 500s and 504s. |
| `apply_behaviour_profile(profile)` | `normal`, `slow`, `unstable`, `broken` or `clean`. |
| `reset_test_database(confirm="RESET")` | **Destructive**: reloads the original seed data. |

Tool annotations tell clients which tools only read (`readOnlyHint`) and which one destroys
data (`destructiveHint`), so a client can ask before running it.

## 4. Security model

| Layer | Rule |
|---|---|
| Network | Published on `127.0.0.1:8765` only. Inside Docker it reaches PostgreSQL on the internal `db_net` network and the backend on `app_net`. |
| Authentication | Every HTTP request except `/healthz` needs `Authorization: Bearer <token>`, compared in constant time; otherwise `401`. |
| DNS rebinding | Requests whose `Host` header is not `localhost`, `127.0.0.1`, `[::1]` or `mcp-server` are refused, so a web page cannot call the server from your browser. Add hosts with `MCP_ALLOWED_HOSTS`. |
| Authorization | Each administrative tool checks for the admin role itself; a reader gets a tool error explaining which token is needed. |
| Database | Queries run as `qa_readonly`: `SELECT` only, no access to `user_credentials`, `refresh_tokens` or `sql_query_history`, `default_transaction_read_only = on`. Every query runs in a `READ ONLY` transaction that is always rolled back. |
| Queries | Allow-listed statement types; sent as a prepared statement, so PostgreSQL refuses more than one statement; `MCP_QUERY_TIMEOUT_MS` (5 s) timeout; at most `MCP_MAX_ROWS` (200) rows. |
| Changes | Administrative tools never touch the database directly. They call the backend REST API as `admin_user` (`MCP_BACKEND_ADMIN_USERNAME`), so the backend's validation, permissions (`behaviour:control`, `database:reset`) and audit log apply. Their requests carry `X-Request-ID: mcp-…`: search the audit log for `mcp-` to see what agents changed. |
| Destructive reset | Needs the admin token, `confirm="RESET"`, `ALLOW_DESTRUCTIVE_OPERATIONS=true` and a non-production environment (checked by the backend). |
| Production | With `ENVIRONMENT=production` the administrative tools are always disabled, whatever `MCP_ADMIN_TOOLS_ENABLED` says. |
| Logging | Every tool call is logged with the tool, the role and the arguments (never tokens): `make mcp-logs`. |

## 5. Configuration

All in `.env` (see `.env.example`); restart with `make restart` after a change.

| Variable | Default | Meaning |
|---|---|---|
| `MCP_PORT` | `8765` | Host port of the HTTP endpoint. |
| `MCP_READ_TOKEN` / `MCP_ADMIN_TOKEN` | generated | Access tokens (at least 24 characters, must differ). |
| `MCP_ADMIN_TOOLS_ENABLED` | `true` | `false` makes every token read-only. |
| `MCP_STDIO_ROLE` | `reader` | Role for the stdio transport: `reader` or `admin`. |
| `MCP_MAX_ROWS` | `200` | Upper limit for `execute_read_query` (1-1000). |
| `MCP_QUERY_TIMEOUT_MS` | `5000` | Statement timeout for every query (100-30000). |
| `MCP_BACKEND_ADMIN_USERNAME` | `admin_user` | Back-office account used by the administrative tools (its password is `ADMIN_PASSWORD`). |
| `MCP_ALLOWED_HOSTS` | (empty; `DOMAIN` on a server) | Extra `Host` values, e.g. `qa.example.com` behind a reverse proxy (`qa.example.com:*` with an explicit port). |
| `MCP_PUBLIC` | `false` | Server deployments only: `true` publishes `https://<DOMAIN>/mcp` through Caddy. |

### On a server

On a VPS deployment the MCP port stays on the server's `127.0.0.1`. Open an SSH tunnel
(`ssh -N -L 8765:127.0.0.1:8765 <user>@<server>`) and use the commands above unchanged, with
the tokens from the server's `.env`; or set `MCP_PUBLIC=true` to serve it at
`https://<domain>/mcp`. Administrative tools are always off when `ENVIRONMENT=production`.
See [DEPLOYMENT.md](DEPLOYMENT.md#9-ai-agents-mcp-on-the-server).

## 6. Try it: a prompt for your agent

> Use the qa-playground MCP tools. Check the application state first. Then find out how an order
> is stored: which tables, which relationships. Look up order ORD-100001 and explain its payment
> history. Finally list every product that is low on stock and suggest three API tests and three
> SQL checks for the checkout flow, using the real endpoint paths from get_api_endpoints.

A more advanced exercise for the admin token: *"Switch on slow mode for `/api/v1/products` at
3 seconds, tell me which UI tests would now need longer waits, then switch it off again."*

## 7. Troubleshooting

| Symptom | Fix |
|---|---|
| `401` / client says unauthorized | Wrong or missing token. Copy it again from `make mcp-info`; the header must be `Authorization: Bearer <token>`. |
| `required variable MCP_READ_TOKEN is missing` on start | Your `.env` predates Phase 5: run `make env` (adds the keys), then `make start`. |
| `403`/`421` with a valid token | The `Host` header is not allowed. Use `localhost`, or add the host to `MCP_ALLOWED_HOSTS`. |
| "needs the administrative token" | You connected with the read token. Use the admin token, or a second client entry. |
| "administrative tools are off" | `MCP_ADMIN_TOOLS_ENABLED=false` or `ENVIRONMENT=production`. |
| stdio client: "Connection closed" | Run the command from the project folder (or use `docker compose -f <path>/docker-compose.yml`), and make sure the stack is running. |
| Query "cancelled" | It ran longer than `MCP_QUERY_TIMEOUT_MS`. Add a `WHERE` or `LIMIT`. |
| Anything else | `make mcp-logs` and `make status`. |

## 8. Tests

```bash
make test-mcp     # 54 tests inside the mcp-server container, against the running stack
make test-all     # backend and MCP suites
```

The suite covers every tool, the read-only guarantees (writes, multiple statements, writes hidden
in a CTE, secret tables, timeouts, row limits), authorization for every administrative tool,
the HTTP token checks and the DNS-rebinding protection. It never resets the database.
