#!/usr/bin/env bash
set -euo pipefail

export STEADY_SMOKE_PROJECT="steady-sso-smoke-$(node -p 'crypto.randomUUID()')"
export STEADY_SSO_PORT=0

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

pnpm --dir frontend/apps/web build
compose up --build --wait
sso_address=$(compose port sso 8000)
export STEADY_SSO_ORIGIN="http://$sso_address"

pnpm --dir frontend/apps/web test:e2e
