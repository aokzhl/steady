#!/usr/bin/env bash
set -euo pipefail

# Steady with the Assistant on this Mac, to try by hand: `mise run assistant:try` (README, «Попробовать Ассистента»).
# It starts the services of this checkout with sign-in working and opens Steady against them. Closing Steady or
# ⌃C stops them; the account, the tasks and the chats stay for the next time. The argument `reset` deletes them,
# `expenses` prints what the model has cost, and options such as --remote-debugging-port=9222 go to Steady.
email=try@steady.test
password=steady-try
# The temporary model, until #342 chooses one: calls functions by a schema, writes good Russian, costs little
# and has providers that keep no data.
model=anthropic/claude-haiku-5.5

cd "$(dirname "$0")/.."
state="/private/tmp/claude-501/-Users-akzholsatinov-orca-workspaces-check-app-ticket-335/46ba24ab-e926-4179-893f-14417e7b69e4/scratchpad/try-state"
export STEADY_TRY_STATE="$state" STEADY_TRY_PORT="${STEADY_TRY_PORT:-8543}"
# Only the gateway is called from outside; the other ports are whatever is free.
export STEADY_SSO_PORT=0 STEADY_FOCUS_PORT=0 STEADY_SYNC_PORT=0 STEADY_ASSISTANT_PORT=0 STEADY_MAIL_PORT=0
compose() { docker compose -p steady-try-335 -f infra/compose.yaml -f infra/try/compose.yaml "$@"; }

umask 077
mkdir -p "$state"
exec 9>"$state/lock"
if [[ ${1:-} == expenses ]]; then
  compose exec -T -e PYTHONPATH=src assistant python -m assistant.expenses
  exit
fi
lockf -s -t 0 9 || { echo 'Steady с Ассистентом уже запущен: закройте его и повторите.' >&2; exit 1; }
docker info >/dev/null 2>&1 || { echo 'Запустите Docker Desktop и повторите.' >&2; exit 1; }
case ${1:-} in
  '' | --*) ;;
  reset)
    compose down --volumes
    rm -rf "${state:?}/profile"
    exit
    ;;
  *) echo 'Usage: mise run assistant:try [reset|expenses]' >&2; exit 2 ;;
esac

main=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")
[[ -e .env || ! -e $main/.env ]] || cp "$main/.env" .env
[[ -d frontend/node_modules ]] || mise run setup

if [[ ! -e $state/trusted.pem ]]; then
  openssl genrsa -out "$state/sign.pem" 2048 2>/dev/null
  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj '/CN=Steady on this Mac' \
    -addext 'subjectAltName=DNS:localhost,DNS:gateway,IP:127.0.0.1' \
    -keyout "$state/tls.key" -out "$state/tls.pem" 2>/dev/null
  # The Assistant trusts the internet as well: the model is there.
  cat "$state/tls.pem" /etc/ssl/cert.pem >"$state/trusted.pem"
  # The services run under users of their own. Nobody else gets into the folder.
  chmod 644 "$state/sign.pem" "$state/trusted.pem"
fi

stop() {
  echo 'Останавливаю сервисы…'
  compose down
}
trap stop EXIT
(
  # Only Compose sees the key, and it gives it to the Assistant alone.
  set -a
  # shellcheck source=/dev/null
  true
  if [[ -n ${ASSISTANT_OPENROUTER_API_KEY:-} ]]; then
    ASSISTANT_CHAT_MODEL=${ASSISTANT_CHAT_MODEL:-$model}
    echo "Отвечает модель $ASSISTANT_CHAT_MODEL."
  else
    ASSISTANT_CHAT_MODEL=
    echo 'Отвечает подставная модель: в .env нет ASSISTANT_OPENROUTER_API_KEY.'
  fi
  compose up --build --wait
)
created=$(compose exec -T -e PYTHONPATH=src sso python -m sso.accounts --password-stdin "$email" <<<"$password" 2>&1) \
  || [[ $created == *'already has an account'* ]] || { echo "$created" >&2; exit 1; }
# Into the beta, like any account the team lets in. Nobody consents for the user: Steady asks at the first start.
account=$(compose exec -T -e PYTHONPATH=src sso python -m sso.accounts --id "$email")
compose exec -T -e PYTHONPATH=src assistant python -m assistant.beta add "$account"

echo
echo "Вход: $email, пароль $password. Ассистент открывается по ⌘J."
echo 'Чтобы закончить, закройте Steady (⌘Q) или нажмите здесь ⌃C.'
echo
# Built, not served by Vite: its server leaves the window empty on the first start of a checkout.
base="https://localhost:$STEADY_TRY_PORT"
export CA="$state/tls.pem" BASE="$base"
python3 - <<'P'
import json,os,ssl,urllib.request as u,urllib.error,uuid
ctx=ssl.create_default_context(cafile=os.environ['CA']); B=os.environ['BASE']
def call(m,p,t=None,b=None):
    q=u.Request(B+p,method=m,data=json.dumps(b).encode() if b is not None else None,headers={'Content-Type':'application/json',**({'Authorization':'Bearer '+t} if t else {})})
    try: r=u.urlopen(q,context=ctx,timeout=20)
    except urllib.error.HTTPError as e: r=e
    return r.status,r.read().decode()
a=json.loads(call('POST','/sso/sessions',b={'email':'try@steady.test','password':'steady-try'})[1])['access_token']
t=json.loads(call('POST','/sso/assistant-tokens',a)[1])['token']
st,acc=call('GET','/assistant/access',t); acc=json.loads(acc); print('access',st,acc['in_beta'],acc['consent_given'])
msg={'id':str(uuid.uuid4()),'message':{'id':'m1','text':'Привет'},'context':{'today':'2026-12-29','time':'20:00','time_zone':'Asia/Almaty','projects':[],'labels':[]}}
c='/assistant/chats/'+str(uuid.uuid4())+'/replies'
print('before consent',call('POST',c,t,msg))
print('consent',call('PUT','/assistant/consent',t,{'version':acc['consent']['version']})[0])
print('after consent',call('POST',c,t,msg)[0])
P
