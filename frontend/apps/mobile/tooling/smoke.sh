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
url=$(node -p 'encodeURIComponent(process.argv[1])' "http://127.0.0.1:$port")
launch_url="exp+steady-mobile://?__expo_url=$url"

node node_modules/expo/bin/cli start --dev-client --localhost --port "$port" > "$output/metro.log" 2>&1 &
metro_pid=$!
reverse_added=false
bundle_dir=''
cleanup() {
  kill "$metro_pid" 2>/dev/null || true
  if [[ "$reverse_added" == true ]]; then
    adb -s "$device" reverse --remove "tcp:$port" >/dev/null 2>&1 || true
  fi
  if [[ -n "$bundle_dir" ]]; then rm -rf "$bundle_dir"; fi
}
trap cleanup EXIT

for _ in {1..30}; do
  kill -0 "$metro_pid"
  if curl --silent --fail "http://127.0.0.1:$port/status" | grep -q packager-status:running; then break; fi
  sleep 1
done
curl --silent --fail "http://127.0.0.1:$port/status" | grep -q packager-status:running

if [[ "$platform" == ios ]]; then
  bundle_dir=$(mktemp -d "${TMPDIR:-/tmp}/steady-ios.XXXXXX")
  pnpm ios --device generic --output "$bundle_dir"
  xcrun simctl install "$device" "$bundle_dir/Steady.app"
  xcrun simctl openurl "$device" "$launch_url"
else
  pnpm android --device "$device" --no-bundler
  if ! adb -s "$device" reverse --list | grep -q " tcp:$port tcp:$port$"; then
    adb -s "$device" reverse "tcp:$port" "tcp:$port"
    reverse_added=true
  fi
  adb -s "$device" shell am force-stop app.steady.mobile
  adb -s "$device" shell am start -W -a android.intent.action.VIEW -d "$launch_url" app.steady.mobile
fi

result=0
maestro --device "$device" test --test-output-dir "$output/maestro" tooling/readiness.yaml || result=$?
if [[ "$platform" == ios ]]; then
  xcrun simctl io "$device" screenshot "$output/steady.png"
else
  adb -s "$device" exec-out screencap -p > "$output/steady.png"
  if [[ "$result" != 0 ]]; then
    adb -s "$device" logcat -d -s ReactNative ReactNativeJS ExpoDevLauncher AndroidRuntime > "$output/logcat.txt"
  fi
fi
if [[ "$result" != 0 ]]; then exit "$result"; fi
echo "Steady on $platform verified sso and Focus readiness."
