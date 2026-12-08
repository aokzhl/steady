#!/usr/bin/env bash
set -euo pipefail

platform=${1:-}
device=${2:-}
if [[ "$platform" != ios && "$platform" != android ]] || [[ -z "$device" ]]; then
  echo 'Usage: mise run mobile:smoke <ios|android> <simulator UUID or emulator serial>' >&2
  exit 2
fi

output=${STEADY_MOBILE_SMOKE_OUTPUT:-"$PWD/test-results/$platform"}
mkdir -p "$output"
port=${STEADY_MOBILE_METRO_PORT:-8081}
host=127.0.0.1
if [[ "$platform" == android ]]; then host=10.0.2.2; fi
url=$(node -p 'encodeURIComponent(process.argv[1])' "http://$host:$port")
launch_url="steady://expo-development-client/?url=$url"

node node_modules/expo/bin/cli start --dev-client --localhost --port "$port" > "$output/metro.log" 2>&1 &
metro_pid=$!
trap 'kill "$metro_pid" 2>/dev/null || true' EXIT

for _ in {1..30}; do
  kill -0 "$metro_pid"
  if curl --silent --fail "http://127.0.0.1:$port/status" | grep -q packager-status:running; then break; fi
  sleep 1
done
curl --silent --fail "http://127.0.0.1:$port/status" | grep -q packager-status:running

if [[ "$platform" == ios ]]; then
  pnpm ios --device "$device" --no-bundler
  xcrun simctl openurl "$device" "$launch_url"
else
  pnpm android --device "$device" --no-bundler
  adb -s "$device" shell am start -W -a android.intent.action.VIEW -d "$launch_url" app.steady.mobile
fi

maestro --device "$device" test --debug-output "$output/maestro" tooling/readiness.yaml
if [[ "$platform" == ios ]]; then
  xcrun simctl io "$device" screenshot "$output/steady.png"
else
  adb -s "$device" exec-out screencap -p > "$output/steady.png"
fi
echo "Steady on $platform verified sso and Focus readiness."
