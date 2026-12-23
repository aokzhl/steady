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
# The lock alone gives the turn to any waiting command, so one could wait for hours while later
# ones pass. Each command takes a ticket, and only the oldest ticket may take the lock.
queue="$HOME/Library/Caches/steady-heavy-check.queue"
mkdir -p "$queue"
ticket="$queue/$(date +%s)-$$"
: > "$ticket"
trap 'rm -f "$ticket"' EXIT
first_in_queue() {
  local other
  for other in "$queue"/*; do
    [[ $other == "$ticket" ]] && return 0
    # A killed command leaves its ticket behind, and its number may already belong to another one.
    [[ $(ps -o command= -p "${other##*-}") == *one-at-a-time.sh* ]] && return 1
    rm -f "$other"
  done
}
waiting=
until first_in_queue && lockf -s -t 0 9; do
  if [[ -z $waiting ]]; then
    echo 'Жду, пока закончится другая тяжёлая проверка на этом Mac…' >&2
    waiting=1
  fi
  sleep 1
done
rm -f "$ticket"
# The simulator that mobile:smoke keeps booted gives its memory back to any other check.
if [[ $* != *apps/mobile/tooling/* && -n $(ls "$HOME/Library/Caches/steady-mobile-smoke/warm" 2>/dev/null) ]]; then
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
