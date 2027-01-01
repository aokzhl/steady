#!/usr/bin/env bash
set -euo pipefail

# The HTTPS stand: sso, a stand-in for Google, Focus, the Assistant with a scripted model, PostgreSQL, Mailpit, a real PowerSync Service and accounts A and B. Run from
# the root after `mise run setup`; needs Docker. Arguments name the checks to run in order:
#   auth     registration, password reset, sign-in through Google, session contracts, token lifetimes of sso and Focus, a reply of the Assistant
#   sync     MVP 27–30 with two package clients on Node as the Mac and the iPhone; `--part 1/2` after it
#            runs one half of `replication-smoke.ts`, for two machines at the same time
#   desktop  the packaged Steady.app, packaged again if its sources have changed; the arguments after
#            it name the scenarios of `task-sync-smoke.mjs` to run instead of all
# `images` alone gets the images of the stand, all at once, for a machine that has none of them.
# Any other arguments run as a command against the stand.
mailpit_image=axllent/mailpit:v1.35.1
powersync_image=journeyapps/powersync-service:1.29.1
# PostgreSQL with pgvector, as in Compose; prints the name of the image.
build_postgres() { docker build --quiet --target server infra/postgres; }
usage='Usage: bash tooling/stand.sh {auth|sync [--part K/N]|desktop [scenario...]}... | bash tooling/stand.sh images | bash tooling/stand.sh command [args...]'
case ${1:-} in
  '') echo "$usage" >&2; exit 2 ;;
  images)
    build_postgres & pulls=("$!")
    for name in "$mailpit_image" "$powersync_image"; do docker pull --quiet "$name" & pulls+=("$!"); done
    for pull in "${pulls[@]}"; do wait "$pull"; done
    exit
    ;;
  auth | sync | desktop)
    checks='^((auth|sync( --part [1-9][0-9]*/[1-9][0-9]*)?) )*(desktop .*)?$'
    [[ "$* " =~ $checks ]] || { echo "$usage" >&2; exit 2; }
    ;;
esac
root=$(pwd)
umask 077
# The Assistant of the stand never asks a real model, and nobody else needs the key.
unset ASSISTANT_OPENROUTER_API_KEY ASSISTANT_CHAT_MODEL
# Bare mktemp ignores TMPDIR on macOS, and Docker in CI sees only the home directory.
scratch=$(mktemp -d "${TMPDIR:-/tmp}/steady-stand.XXXXXX")
id=$(uuidgen | tr '[:upper:]' '[:lower:]')
network="steady-sync-$id"
postgres="steady-sync-pg-$id"
powersync="steady-sync-ps-$id"
mailpit="steady-sync-mail-$id"
pids=()
cleanup() {
  local status=$?
  # CI keeps no stand files: a failed run shows the end of the PowerSync log.
  if [[ $status != 0 ]]; then docker logs --tail 30 "$powersync" >&2 2>&1 || true; fi
  for pid in "${pids[@]:-}"; do
    if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
  done
  if [[ ${STEADY_KEEP_LOGS:-0} == 1 ]]; then
    docker logs "$powersync" >"$scratch/powersync.log" 2>&1 || true
    echo "Logs kept in $scratch" >&2
  fi
  docker rm -f "$powersync" "$postgres" "$mailpit" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
  [[ ${STEADY_KEEP_LOGS:-0} == 1 ]] || rm -rf "$scratch"
}
trap cleanup EXIT

postgres_image=$(build_postgres)
docker network create "$network" >/dev/null
export POSTGRES_PASSWORD
POSTGRES_PASSWORD=$(openssl rand -hex 24)
docker run -d --rm --name "$postgres" --network "$network" --network-alias postgres \
  -e POSTGRES_PASSWORD -p 127.0.0.1::5432 \
  -v "$root/infra/postgres/provision-services.sql:/docker-entrypoint-initdb.d/01.sql:ro" \
  -v "$root/infra/assistant/provision-database.sql:/docker-entrypoint-initdb.d/02.sql:ro" \
  "$postgres_image" -c wal_level=logical >/dev/null
for ((i=0; i<60; i++)); do
  # The init scripts restart the server once; wait for the last thing they make.
  if docker exec "$postgres" psql -U postgres -d assistant -tAc "select 1 from pg_extension where extname='vector'" 2>/dev/null | grep -q 1 \
     && docker exec "$postgres" pg_isready -h 127.0.0.1 >/dev/null 2>&1; then break; fi
  sleep 1
done
sleep 2
# Each service role reaches only its own database.
for check in sso:focus sso:assistant sso:postgres sso:template1 focus:sso focus:assistant focus:postgres \
  focus:template1 assistant:sso assistant:focus assistant:postgres assistant:template1; do
  role=${check%%:*} db=${check#*:}
  if denial=$(docker exec -e "PGPASSWORD=steady-local-$role" "$postgres" \
       psql -X -h 127.0.0.1 -U "$role" -d "$db" -c 'SELECT 1' 2>&1) \
     || [[ $denial != *"permission denied for database \"$db\""* ]]; then
    echo "The $role role reached the $db database: $denial" >&2
    exit 1
  fi
done
# Catches the letters of sso. The checks read them at STEADY_MAIL_ORIGIN/api/v1/.
docker run -d --rm --name "$mailpit" -p 127.0.0.1::1025 -p 127.0.0.1::8025 \
  "$mailpit_image" >/dev/null
SSO_SMTP_URL="smtp://$(docker port "$mailpit" 1025/tcp)"
STEADY_MAIL_ORIGIN="http://$(docker port "$mailpit" 8025/tcp)"
export SSO_MAIL_TRANSPORT=smtp SSO_MAIL_FROM='Steady <no-reply@steady.test>' SSO_SMTP_URL STEADY_MAIL_ORIGIN
for ((i=0; i<50; i++)); do
  curl --silent --fail "$STEADY_MAIL_ORIGIN/readyz" >/dev/null && break
  sleep 0.1
done
pg=$(docker port "$postgres" 5432/tcp)
export SSO_DATABASE_URL="postgresql+psycopg://sso:steady-local-sso@$pg/sso"
export FOCUS_DATABASE_URL="postgresql+psycopg://focus:steady-local-focus@$pg/focus"
export ASSISTANT_DATABASE_URL="postgresql+psycopg://assistant:steady-local-assistant@$pg/assistant"
export SSL_CERT_FILE="$scratch/tls.pem" NODE_EXTRA_CA_CERTS="$scratch/tls.pem" STEADY_API_CA_FILE="$scratch/tls.pem"
# tooling/device-link.mjs answers with the stand's certificate for a closed session.
export STEADY_API_KEY_FILE="$scratch/tls.key"
export SSO_SIGNING_KEY_FILE="$scratch/sign.pem"
free_port() { node -e 'const s = require("node:net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close() })'; }
# The browser comes back from Google to the issuer, so it is the address sso really has.
sso_port=$(free_port)
export SSO_ISSUER="https://127.0.0.1:$sso_port"
export FOCUS_ISSUER="$SSO_ISSUER" ASSISTANT_ISSUER="$SSO_ISSUER"
# Focus hands the texts of the tasks over to the Assistant on a port of its own, with a secret of both.
internal=127.0.0.1:$(free_port)
ASSISTANT_INTERNAL_SECRET=$(openssl rand -hex 24)
export ASSISTANT_INTERNAL_ADDRESS="$internal" FOCUS_ASSISTANT_URL="http://$internal"
export ASSISTANT_INTERNAL_SECRET FOCUS_ASSISTANT_SECRET="$ASSISTANT_INTERNAL_SECRET"
# PowerSync reaches the host sso as host.docker.internal.
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=Steady test' \
  -addext 'subjectAltName=IP:127.0.0.1,DNS:host.docker.internal' \
  -keyout "$scratch/tls.key" -out "$SSL_CERT_FILE" 2>/dev/null
# The PowerSync container user reads the public certificate through a bind mount (Linux).
chmod 644 "$SSL_CERT_FILE"
openssl genrsa -out "$SSO_SIGNING_KEY_FILE" 2048 2>/dev/null

start_service() {
  local name=$1 dir="$root/backend/services/$1" port=${2:-0} addr
  (cd "$dir" && .venv/bin/alembic upgrade head)
  (cd "$dir" && exec .venv/bin/uvicorn "$name.app:create_app" --factory --app-dir src \
     --host 127.0.0.1 --port "$port" --ssl-keyfile "$scratch/tls.key" --ssl-certfile "$SSL_CERT_FILE") \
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

# Answers in place of Google and asks on its page who signs in: see the file. No real key is used here.
export SSO_GOOGLE_CLIENT_ID=stand SSO_GOOGLE_CLIENT_SECRET=stand-secret
"$root/backend/services/sso/.venv/bin/python" "$root/backend/services/sso/tests/google_stand_in.py" >"$scratch/google.log" 2>&1 &
pids+=("$!")
for ((i=0; i<100; i++)); do
  SSO_GOOGLE_STAND_IN=$(sed -nE 's|^(http://127\.0\.0\.1:[0-9]+)$|\1|p' "$scratch/google.log")
  [[ -n $SSO_GOOGLE_STAND_IN ]] && break
  sleep 0.1
done
[[ -n $SSO_GOOGLE_STAND_IN ]] || { cat "$scratch/google.log" >&2; exit 1; }
export SSO_GOOGLE_STAND_IN

start_service sso "$sso_port"
export STEADY_SSO_ORIGIN="$service_url" FOCUS_JWKS_URL="$service_url/.well-known/jwks.json"
export ASSISTANT_JWKS_URL="$FOCUS_JWKS_URL"
start_service focus
export STEADY_FOCUS_ORIGIN="$service_url"
start_service assistant
export STEADY_ASSISTANT_ORIGIN="$service_url"

host_alias=()
if [[ $(uname -s) == Linux ]]; then
  # Without Docker Desktop the host alias would lead to the host, but sso listens on loopback
  # only: a forwarder on the stand network's gateway passes PowerSync's JWKS requests to sso.
  gateway=$(docker network inspect -f '{{(index .IPAM.Config 0).Gateway}}' "$network")
  node -e '
    const net = require("node:net")
    const [host, port] = process.argv.slice(1)
    net.createServer((client) => {
      const upstream = net.connect(Number(port), "127.0.0.1")
      client.pipe(upstream).pipe(client)
      client.on("error", () => upstream.destroy())
      upstream.on("error", () => client.destroy())
    }).listen(Number(port), host)
  ' "$gateway" "$sso_port" &
  pids+=("$!")
  # Probe from inside the stand network, where PowerSync will connect from.
  forwarded() { docker exec "$postgres" bash -c "exec 3<>/dev/tcp/$gateway/$sso_port" 2>/dev/null; }
  for ((i=0; i<50; i++)); do forwarded && break; sleep 0.1; done
  forwarded || { echo "sso is not reachable from the stand network at $gateway" >&2; exit 1; }
  host_alias=(--add-host "host.docker.internal:$gateway")
fi
docker run -d --name "$powersync" --network "$network" ${host_alias[@]+"${host_alias[@]}"} -p 127.0.0.1::8080 \
  -v "$root/infra/powersync/service.yaml:/config/service.yaml:ro" \
  -v "$SSL_CERT_FILE:/config/ca.pem:ro" \
  -e POWERSYNC_CONFIG_PATH=/config/service.yaml \
  -e PS_FOCUS_DATABASE_URL=postgresql://powersync:steady-local-powersync@postgres:5432/focus \
  -e PS_STORAGE_DATABASE_URL=postgresql://powersync:steady-local-powersync@postgres:5432/powersync_storage \
  -e PS_SSO_JWKS_URL="${STEADY_SSO_ORIGIN/127.0.0.1/host.docker.internal}/.well-known/jwks.json" \
  -e NODE_EXTRA_CA_CERTS=/config/ca.pem \
  "$powersync_image" start -r unified >/dev/null
sync_port=$(docker port "$powersync" 8080/tcp | cut -d: -f2)
# Clients send the sync token only over HTTPS, like every other credentialed request.
node "$root/tooling/tls-tunnel.mjs" "$scratch/tls.key" "$SSL_CERT_FILE" "$sync_port" >"$scratch/tunnel.log" 2>&1 &
pids+=("$!")
for ((i=0; i<120; i++)); do
  STEADY_SYNC_ORIGIN=$(head -n1 "$scratch/tunnel.log")
  if [[ -n "$STEADY_SYNC_ORIGIN" ]] && curl --silent --fail --cacert "$SSL_CERT_FILE" "$STEADY_SYNC_ORIGIN/probes/readiness" >/dev/null; then break; fi
  sleep 0.5
done
export STEADY_SYNC_ORIGIN
curl --silent --fail --cacert "$SSL_CERT_FILE" "$STEADY_SYNC_ORIGIN/probes/readiness" >/dev/null || { docker logs "$powersync" >&2; exit 1; }

create_account() (
  cd "$root/backend/services/sso"
  PYTHONPATH=src .venv/bin/python -m sso.accounts --password-stdin "$1" <<<"$2"
)
export STEADY_TEST_EMAIL=sync-a@example.test STEADY_TEST_EMAIL_B=sync-b@example.test
export STEADY_TEST_PASSWORD STEADY_TEST_PASSWORD_B STEADY_TEST_ACCOUNT_ID STEADY_TEST_ACCOUNT_ID_B
STEADY_TEST_PASSWORD=$(openssl rand -hex 24)
STEADY_TEST_PASSWORD_B=$(openssl rand -hex 24)
STEADY_TEST_ACCOUNT_ID=$(create_account "$STEADY_TEST_EMAIL" "$STEADY_TEST_PASSWORD")
STEADY_TEST_ACCOUNT_ID_B=$(create_account "$STEADY_TEST_EMAIL_B" "$STEADY_TEST_PASSWORD_B")
# Both are in the beta of the Assistant, and each check gives its own consent.
for account in "$STEADY_TEST_ACCOUNT_ID" "$STEADY_TEST_ACCOUNT_ID_B"; do
  (cd "$root/backend/services/assistant" && PYTHONPATH=src .venv/bin/python -m assistant.beta add "$account")
done
export STEADY_POSTGRES_CONTAINER="$postgres"

case $1 in
  auth | sync | desktop) ;;
  *) "$@"; exit ;;
esac
# The others run after a failure too, so that one run tells everything there is to fix.
failed=()
while (($#)); do
  check=$1
  shift
  case $check in
    auth)
      python3 tooling/session-contract-smoke.py || failed+=(session-contract)
      python3 tooling/registration-smoke.py || failed+=(registration)
      python3 tooling/google-smoke.py "$scratch/sso.log" || failed+=(google)
      python3 tooling/assistant-smoke.py || failed+=(assistant)
      PYTHONPATH="$root/backend/services/sso/src" "$root/backend/services/sso/.venv/bin/python" \
        -m pytest -q tooling/test_session_expiry.py || failed+=(session-expiry)
      PYTHONPATH="$root/backend/services/focus/src" "$root/backend/services/focus/.venv/bin/python" \
        -m pytest -q tooling/test_access_token_expiry.py || failed+=(access-token-expiry)
      ;;
    sync)
      part=()
      if [[ ${1:-} == --part ]]; then part=("$1" "$2"); shift 2; fi
      (cd "$root/frontend/packages/task-sync" && node --experimental-strip-types --no-warnings tooling/replication-smoke.ts ${part[@]+"${part[@]}"}) || failed+=(sync)
      ;;
    desktop)
      (cd "$root/frontend/apps/desktop" && node --no-warnings tooling/task-sync-smoke.mjs "$@") || failed+=(desktop)
      break
      ;;
  esac
done
if ((${#failed[@]})); then
  echo "Не прошли на стенде: ${failed[*]}." >&2
  exit 1
fi
