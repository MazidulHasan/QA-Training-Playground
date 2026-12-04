#!/bin/sh
# Container start-up: wait for PostgreSQL, apply migrations and grants,
# seed an empty database, then serve the API.
set -e

python -m app.cli wait-for-db --timeout 60
python -m app.cli migrate

if [ "${SEED_ON_STARTUP:-true}" = "true" ]; then
  python -m app.cli seed --if-empty
fi

exec uvicorn app.main:app \
  --host 0.0.0.0 \
  --port 8000 \
  --workers "${UVICORN_WORKERS:-1}" \
  --proxy-headers \
  --forwarded-allow-ips "*" \
  --no-access-log
