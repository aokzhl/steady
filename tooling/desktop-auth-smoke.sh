#!/usr/bin/env bash
set -euo pipefail

root=$(pwd)
desktop="$root/frontend/apps/desktop"
mode=${1:-}
if [[ "$mode" == --with-test-accounts && $# -lt 2 ]]; then
  echo 'Usage: desktop-auth-smoke.sh --with-test-accounts command [args...]' >&2
  exit 2
fi
if [[ -z "$mode" ]] && [[ -n ${STEADY_TEST_EMAIL:-} || -n ${STEADY_TEST_PASSWORD:-} || -n ${STEADY_TEST_ACCOUNT_ID:-} ]]; then
  (cd "$desktop" && node tooling/auth-smoke.mjs)
  exit
fi

# Isolated service databases and credentials for the packaged app.
umask 077
scratch=$(mktemp -d)
container="steady-auth-$(uuidgen | tr '[:upper:]' '[:lower:]')"
pids=()
cleanup() {
  for pid in "${pids[@]:-}"; do
    if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
  done
  docker rm -f "$container" >/dev/null 2>&1 || true
  rm -rf "$scratch"
}
trap cleanup EXIT
export POSTGRES_PASSWORD
POSTGRES_PASSWORD=$(openssl rand -hex 24)
docker run -d --rm --name "$container" -e POSTGRES_PASSWORD -p 127.0.0.1::5432 \
  -v "$root/infra/postgres/01-sso.sql:/docker-entrypoint-initdb.d/01.sql:ro" \
  -v "$root/infra/postgres/provision-services.sql:/docker-entrypoint-initdb.d/02.sql:ro" \
  postgres:17.12-bookworm >/dev/null
for ((i=0; i<60; i++)); do
  if docker exec "$container" pg_isready -h 127.0.0.1 >/dev/null; then break; fi
  sleep 1
done
pg=$(docker port "$container" 5432/tcp)
export SSO_DATABASE_URL="postgresql+psycopg://sso:steady-local-sso@$pg/sso"
export FOCUS_DATABASE_URL="postgresql+psycopg://focus:steady-local-focus@$pg/focus"
export STEADY_API_CA_FILE="$scratch/tls.pem" SSL_CERT_FILE="$scratch/tls.pem"
export SSO_SIGNING_KEY_FILE="$scratch/sign.pem"
export SSO_ISSUER=https://steady.test/sso FOCUS_ISSUER=https://steady.test/sso
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=Steady test' \
  -addext 'subjectAltName=IP:127.0.0.1' -keyout "$scratch/tls.key" -out "$SSL_CERT_FILE" 2>/dev/null
openssl genrsa -out "$SSO_SIGNING_KEY_FILE" 2048 2>/dev/null

start_service() {
  local name=$1 dir="$root/backend/services/$1" addr
  (cd "$dir" && .venv/bin/alembic upgrade head)
  (cd "$dir" && exec .venv/bin/uvicorn "$name.app:create_app" --factory --app-dir src \
     --host 127.0.0.1 --port 0 --ssl-keyfile "$scratch/tls.key" --ssl-certfile "$SSL_CERT_FILE") \
     >"$scratch/$name.log" 2>&1 &
  pids+=("$!")
  for ((i=0; i<100; i++)); do
    addr=$(sed -nE 's|.*Uvicorn running on (https://127\.0\.0\.1:[0-9]+).*|\1|p' "$scratch/$name.log")
    if [[ -n "$addr" ]] && curl --silent --fail --cacert "$SSL_CERT_FILE" "$addr/health/ready" >/dev/null; then
      service_url=$addr
      return
    fi
    sleep 0.1
  done
  cat "$scratch/$name.log" >&2
  return 1
}

export SSO_WEB_ORIGIN=https://steady.test SSO_WEB_SESSION_PATH=/web/sessions
start_service sso
export STEADY_SSO_ORIGIN="$service_url" FOCUS_JWKS_URL="$service_url/.well-known/jwks.json"
start_service focus
export STEADY_FOCUS_ORIGIN="$service_url"
create_account() (
  cd "$root/backend/services/sso"
  PYTHONPATH=src .venv/bin/python -m sso.accounts --password-stdin "$1" <<<"$2"
)
export STEADY_TEST_EMAIL=smoke@example.test
export STEADY_TEST_PASSWORD STEADY_TEST_ACCOUNT_ID
STEADY_TEST_PASSWORD=$(openssl rand -hex 24)
STEADY_TEST_ACCOUNT_ID=$(create_account "$STEADY_TEST_EMAIL" "$STEADY_TEST_PASSWORD")
if [[ "$mode" == --with-test-accounts ]]; then
  shift
  export STEADY_TEST_EMAIL_B=smoke-b@example.test STEADY_TEST_PASSWORD_B STEADY_TEST_ACCOUNT_ID_B
  STEADY_TEST_PASSWORD_B=$(openssl rand -hex 24)
  STEADY_TEST_ACCOUNT_ID_B=$(create_account "$STEADY_TEST_EMAIL_B" "$STEADY_TEST_PASSWORD_B")
  "$@"
  exit
fi
python3 tooling/session-contract-smoke.py
PYTHONPATH="$root/backend/services/sso/src" "$root/backend/services/sso/.venv/bin/python" -m pytest -q tooling/test_session_expiry.py
PYTHONPATH="$root/backend/services/focus/src" "$root/backend/services/focus/.venv/bin/python" -m pytest -q tooling/test_access_token_expiry.py
if [[ "$mode" != --api-only ]]; then
  (cd "$desktop" && node tooling/auth-smoke.mjs)
fi
