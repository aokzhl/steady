#!/usr/bin/env bash
set -euo pipefail

# Runs a heavy check alone on this Mac: tooling/one-at-a-time.sh command [args...]
# Simulators, the Docker stand and the packaged app together do not fit into the memory of a
# laptop, and checks from several worktrees slow each other down until they time out. So every
# such command waits here for the previous one. A command started by another one under the lock
# runs at once. Linux runs without the lock: CI has a machine per job.
if [[ $(uname -s) != Darwin || -n ${STEADY_HEAVY_CHECK:-} ]]; then exec "$@"; fi
export STEADY_HEAVY_CHECK=1
exec 9>"$HOME/Library/Caches/steady-heavy-check.lock"
if ! lockf -s -t 0 9; then
  echo 'Жду, пока закончится другая тяжёлая проверка на этом Mac…' >&2
  lockf 9
fi
# A phone left booted by mobile:smoke gives its memory back before anything else heavy starts.
if [[ "$*" != *mobile/tooling/smoke.mjs* && -n $(ls "$HOME/Library/Caches/steady-mobile-smoke/warm" 2>/dev/null) ]]; then
  node --no-warnings "$(dirname "$0")/../frontend/apps/mobile/tooling/smoke/warm.mjs" --now 9>&- || true
fi
# Only this shell holds the lock: neither a daemon the command leaves behind keeps it, nor does a
# cancelled command lose it before its own cleanup ends.
"$@" <&0 9>&- &
child=$!
for signal in INT TERM HUP; do trap "kill -$signal $child 2>/dev/null || true" "$signal"; done
status=0
wait "$child" || status=$?
while kill -0 "$child" 2>/dev/null; do
  status=0
  wait "$child" || status=$?
done
exit "$status"
