# Development without Docker

Docker is the supported way to run the playground. For working on the code you
can also run the backend and frontend directly.

## Requirements

* Python 3.12+
* Node.js 22 LTS
* PostgreSQL 16 with the roles from `infra/postgres/init/01-create-roles.sh`

## Database

Create an empty database and run the init script against it with the same
variables Docker would pass (it creates `qa_app`, `qa_sql_practice`,
`qa_readonly` and the `<db>_test` database):

```bash
export POSTGRES_USER=postgres POSTGRES_DB=qa_playground PGHOST=127.0.0.1 PGPORT=5432
export APP_DB_USER=qa_app APP_DB_PASSWORD=change-me
export SQL_PRACTICE_DB_USER=qa_sql_practice SQL_PRACTICE_DB_PASSWORD=change-me-too
export READONLY_DB_USER=qa_readonly READONLY_DB_PASSWORD=change-me-three
createdb qa_playground
bash infra/postgres/init/01-create-roles.sh
```

## Backend

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt

export POSTGRES_HOST=127.0.0.1 POSTGRES_PORT=5432 POSTGRES_DB=qa_playground
export APP_DB_USER=qa_app APP_DB_PASSWORD=change-me
export SQL_PRACTICE_DB_PASSWORD=change-me-too
export JWT_SECRET_KEY=$(python -c "import secrets; print(secrets.token_hex(32))")
export DEMO_USER_PASSWORD='Playground@123' ADMIN_PASSWORD='Admin@123'
export ALLOW_DESTRUCTIVE_OPERATIONS=true BCRYPT_ROUNDS=4

python -m app.cli migrate && python -m app.cli seed --if-empty
uvicorn app.main:app --reload --port 8000

pytest -q              # tests use the qa_playground_test database
ruff check . && ruff format --check .
```

## Frontend

```bash
cd frontend
npm install
npm run dev            # http://localhost:5173, proxies /api to http://localhost:8000
npm run build          # type-check and production build
```

Set `VITE_API_PROXY_TARGET` to proxy to a different backend.

## Adding a migration

```bash
cd backend
alembic revision --autogenerate -m "describe the change"
# Review the generated file: autogenerate does not detect standalone sequences, and it adds an
# op.drop_table_comment(...) for every table (comments live in the migrations): delete those.
python -m app.cli migrate
```

With Docker only, see [CONTRIBUTING.md](../CONTRIBUTING.md#database-migrations).
