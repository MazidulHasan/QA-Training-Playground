#!/bin/bash
# Runs once, when the postgres data volume is first initialised.
# Creates the least-privilege roles used by the playground:
#   APP_DB_USER           owns the application database and schema
#   SQL_PRACTICE_DB_USER  restricted CRUD role for the SQL Practice section
#   READONLY_DB_USER      SELECT-only role for the MCP server
# Table-level grants are applied by the backend after each migration
# (backend/app/db/privileges.py) so that they survive `make reset-db`.
set -euo pipefail

: "${APP_DB_USER:?APP_DB_USER is required}"
: "${APP_DB_PASSWORD:?APP_DB_PASSWORD is required}"
: "${SQL_PRACTICE_DB_USER:?SQL_PRACTICE_DB_USER is required}"
: "${SQL_PRACTICE_DB_PASSWORD:?SQL_PRACTICE_DB_PASSWORD is required}"
: "${READONLY_DB_USER:?READONLY_DB_USER is required}"
: "${READONLY_DB_PASSWORD:?READONLY_DB_PASSWORD is required}"

psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" \
  --dbname "$POSTGRES_DB" \
  -v db_name="$POSTGRES_DB" \
  -v test_db_name="${POSTGRES_DB}_test" \
  -v app_user="$APP_DB_USER" \
  -v app_password="$APP_DB_PASSWORD" \
  -v practice_user="$SQL_PRACTICE_DB_USER" \
  -v practice_password="$SQL_PRACTICE_DB_PASSWORD" \
  -v readonly_user="$READONLY_DB_USER" \
  -v readonly_password="$READONLY_DB_PASSWORD" <<-'EOSQL'
	-- Application owner: may create objects only inside its own database.
	CREATE ROLE :"app_user" LOGIN PASSWORD :'app_password'
	  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;

	-- SQL Practice role: data manipulation only, enforced limits.
	CREATE ROLE :"practice_user" LOGIN PASSWORD :'practice_password'
	  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 20;
	ALTER ROLE :"practice_user" SET statement_timeout = '5s';
	ALTER ROLE :"practice_user" SET lock_timeout = '2s';
	ALTER ROLE :"practice_user" SET idle_in_transaction_session_timeout = '10s';

	-- Read-only role for AI agents (MCP).
	CREATE ROLE :"readonly_user" LOGIN PASSWORD :'readonly_password'
	  NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION CONNECTION LIMIT 10;
	ALTER ROLE :"readonly_user" SET default_transaction_read_only = on;
	ALTER ROLE :"readonly_user" SET statement_timeout = '10s';

	-- Hand the database and its public schema to the application role.
	ALTER DATABASE :"db_name" OWNER TO :"app_user";
	ALTER SCHEMA public OWNER TO :"app_user";
	REVOKE ALL ON SCHEMA public FROM PUBLIC;
	REVOKE ALL ON DATABASE :"db_name" FROM PUBLIC;
	GRANT CONNECT ON DATABASE :"db_name" TO :"app_user", :"practice_user", :"readonly_user";
	GRANT USAGE ON SCHEMA public TO :"practice_user", :"readonly_user";

	-- Separate database for the backend's automated test-suite.
	CREATE DATABASE :"test_db_name" OWNER :"app_user";
EOSQL

# The test database gets the same ownership model.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "${POSTGRES_DB}_test" \
  -v app_user="$APP_DB_USER" <<-'EOSQL'
	ALTER SCHEMA public OWNER TO :"app_user";
	REVOKE ALL ON SCHEMA public FROM PUBLIC;
EOSQL

echo "QA Playground database roles created."
