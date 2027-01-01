#!/usr/bin/env bash
set -euo pipefail

# Steady with the Assistant on this Mac, to try by hand: `mise run assistant:try` (README, «Попробовать Ассистента»).
# It starts the services of this checkout with sign-in working and opens Steady against them. Closing Steady or
# ⌃C stops them; the account, the tasks and the chats stay for the next time. The argument `reset` deletes them,
# `expenses` prints what the model has cost, and options such as --remote-debugging-port=9222 go to Steady.
# STEADY_TRY_NAME gives another set of all of this beside the first one, with a STEADY_TRY_PORT of its own.
email=try@steady.test
password=steady-try
# Chosen by the user after the comparison in docs/assistant.md. Others need their providers beside them: README,
# «Модель и лимиты».
model=mistralai/mistral-5-flash fallback=deepseek/deepseek-v4.1-flash-1214

cd "$(dirname "$0")/.."
name=${STEADY_TRY_NAME:-}
[[ $name =~ ^[a-z0-9-]*$ ]] || { echo 'STEADY_TRY_NAME: только a–z, цифры и дефис.' >&2; exit 2; }
state="$HOME/Library/Application Support/Steady try${name:+ $name}"
export STEADY_TRY_STATE="$state" STEADY_TRY_PORT="${STEADY_TRY_PORT:-8443}"
# Only the gateway is called from outside; the other ports are whatever is free.
export STEADY_SSO_PORT=0 STEADY_FOCUS_PORT=0 STEADY_SYNC_PORT=0 STEADY_ASSISTANT_PORT=0 STEADY_MAIL_PORT=0
compose() { docker compose -p "steady-try${name:+-$name}" -f infra/compose.yaml -f infra/try/compose.yaml "$@"; }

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
  # Only Compose sees the keys, and it gives each to its own service alone.
  set -a
  # shellcheck source=/dev/null
  [[ ! -e .env ]] || . ./.env
  if [[ -n ${ASSISTANT_OPENROUTER_API_KEY:-} ]]; then
    # The second model belongs to the first: another one named alone stays alone.
    [[ -n ${ASSISTANT_CHAT_MODEL:-} ]] || ASSISTANT_FALLBACK_MODEL=${ASSISTANT_FALLBACK_MODEL:-$fallback}
    ASSISTANT_CHAT_MODEL=${ASSISTANT_CHAT_MODEL:-$model}
    echo "Отвечает модель $ASSISTANT_CHAT_MODEL${ASSISTANT_FALLBACK_MODEL:+, запасная – $ASSISTANT_FALLBACK_MODEL}."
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
STEADY_API_CA_FILE="$state/tls.pem" \
  STEADY_SSO_ORIGIN="$base/sso" STEADY_FOCUS_ORIGIN="$base/focus" \
  STEADY_SYNC_ORIGIN="$base/sync" STEADY_ASSISTANT_ORIGIN="$base/assistant" \
  pnpm --dir frontend/apps/desktop exec electron-vite preview -- --user-data-dir="$state/profile" "$@"
