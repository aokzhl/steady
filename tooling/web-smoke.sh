#!/usr/bin/env bash
set -euo pipefail

export STEADY_SMOKE_PROJECT="steady-web-smoke-$(node -p 'crypto.randomUUID()')"
export STEADY_SSO_PORT=0
export STEADY_FOCUS_PORT=0

compose() {
  docker compose -f infra/compose.yaml -p "$STEADY_SMOKE_PROJECT" "$@"
}

cleanup() {
  local status=$?
  if [ "$status" -ne 0 ]; then
    compose logs --no-color || true
  fi
  if ! compose down --volumes --rmi local && [ "$status" -eq 0 ]; then
    exit 1
  fi
}
trap cleanup EXIT

db_query() {
  local role=$1 password=$2 db=$3
  shift 3
  compose exec -T -e "PGPASSWORD=$password" -e LC_ALL=C postgres psql \
    -X -h 127.0.0.1 -U "$role" -d "$db" -v ON_ERROR_STOP=1 -At "$@"
}

expect_denied() {
  local role=$1 password=$2 db=$3 result
  if result=$(db_query "$role" "$password" "$db" -c 'SELECT 1' 2>&1); then
    printf '%s can connect to %s\n' "$role" "$db" >&2
    return 1
  fi
  if [[ "$result" != *"permission denied for database \"$db\""* ]]; then
    printf '%s\n' "$result" >&2
    return 1
  fi
}

pnpm --dir frontend/apps/web build
compose up --wait postgres
# Seed a volume initialized with the existing sso-only bootstrap.
db_query sso steady-local-sso sso <<'SQL'
CREATE TABLE existing_sso_data (value text NOT NULL);
INSERT INTO existing_sso_data VALUES ('preserved');
SQL

compose up --build --wait
test "$(db_query sso steady-local-sso sso -c 'SELECT value FROM existing_sso_data')" = preserved
test -n "$(db_query sso steady-local-sso sso -c 'SELECT version_num FROM alembic_version')"
test -n "$(db_query focus steady-local-focus focus -c 'SELECT version_num FROM alembic_version')"
for db in focus postgres template1; do
  expect_denied sso steady-local-sso "$db"
done
for db in sso postgres template1; do
  expect_denied focus steady-local-focus "$db"
done
printf '%s\n' 'Existing sso data preserved and PostgreSQL connections isolated.'
sso_address=$(compose port sso 8000)
focus_address=$(compose port focus 8000)
# A Compose restart can choose a different port when the requested port is 0.
export STEADY_FOCUS_PORT="${focus_address##*:}"
export STEADY_SSO_ORIGIN="http://$sso_address"
export STEADY_FOCUS_ORIGIN="http://$focus_address"

pnpm --dir frontend/apps/web test:e2e
