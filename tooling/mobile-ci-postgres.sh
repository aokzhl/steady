#!/usr/bin/env bash
set -euo pipefail

postgres_bin="$(brew --prefix postgresql@17)/bin"
database_dir=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/steady-postgres.XXXXXX")
database_port=54329
output=${STEADY_MOBILE_SMOKE_OUTPUT:?Set the smoke output directory}
mkdir -p "$output"
sso_pid=''
focus_pid=''

cleanup() {
  if [[ -n "$sso_pid" ]]; then kill "$sso_pid" 2>/dev/null || true; fi
  if [[ -n "$focus_pid" ]]; then kill "$focus_pid" 2>/dev/null || true; fi
  "$postgres_bin/pg_ctl" -D "$database_dir" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$database_dir"
}
trap cleanup EXIT

"$postgres_bin/initdb" -D "$database_dir" -U postgres --auth=trust --no-instructions
"$postgres_bin/pg_ctl" -D "$database_dir" -l "$output/postgres.log" \
  -o "-h 127.0.0.1 -p $database_port" -w start
"$postgres_bin/psql" -X -h 127.0.0.1 -p "$database_port" -U postgres -d postgres \
  -v ON_ERROR_STOP=1 -f infra/postgres/01-sso.sql -f infra/postgres/provision-services.sql

export SSO_DATABASE_URL="postgresql+psycopg://sso:steady-local-sso@127.0.0.1:$database_port/sso"
export FOCUS_DATABASE_URL="postgresql+psycopg://focus:steady-local-focus@127.0.0.1:$database_port/focus"
start_service() (
  cd "backend/services/$1"
  uv run --locked alembic upgrade head
  exec .venv/bin/uvicorn "$1.app:create_app" --factory --app-dir src --host 127.0.0.1 --port "$2"
)
start_service sso 8001 > "$output/sso.log" 2>&1 &
sso_pid=$!
start_service focus 8002 > "$output/focus.log" 2>&1 &
focus_pid=$!

for port in 8001 8002; do
  curl --silent --show-error --fail --retry 30 --retry-delay 1 --retry-connrefused \
    "http://127.0.0.1:$port/health/ready"
done

"$@"
