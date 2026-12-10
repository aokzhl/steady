#!/usr/bin/env bash
set -euo pipefail

# From the root, run inside task-sync-smoke.sh, optionally passing a simulator device type
# and runtime from "xcrun simctl list". Builds the iOS Release app for the stand, then
# checks with Maestro that Today of account A receives its Focus tasks live. Next the
# packaged Steady.app (`mise run desktop:package`) creates a task that the iPhone marks and
# the Mac unmarks, each seen live on the other device. The iPhone reaches the stand through
# tooling/device-link.mjs: it marks the task without a network («Ожидает отправки», also
# after a restart) and the Mac sees the mark once the link is back; after sso has closed its
# session, its unmark shows «Войдите для синхронизации» and reaches the Mac after a sign-in.
# Then the iPhone switches A → B → A while the Mac stays in A: an offline mark of A brings a
# warning on sign-out, stays hidden and unsent in B, Focus refuses B a change of the task of A,
# and the mark reaches the Mac after the return to A. Once sso closes the session of A again,
# signing in to B from its sign-in form warns that an unmark of A stays on the device: cancel
# keeps A, B after confirming, and the unmark reaches the Mac after the return to A. Finally
# Today keeps the tasks after a restart while sso, Focus and PowerSync are unreachable.
if [[ $# -gt 2 || -z ${STEADY_SYNC_ORIGIN:-} || -z ${STEADY_POSTGRES_CONTAINER:-} ]]; then
  echo 'Usage: bash tooling/task-sync-smoke.sh bash tooling/mobile-task-sync-smoke.sh [<device type> <runtime>]' >&2
  exit 2
fi

umask 077
export DEVELOPER_DIR=${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}
export MISE_TRUSTED_CONFIG_PATHS="$PWD"
root=$PWD
mobile="$root/frontend/apps/mobile"
desktop="$root/frontend/apps/desktop"
bundle=${STEADY_DESKTOP_BUNDLE:-$desktop/release/mac$([[ $(uname -m) == arm64 ]] && echo -arm64 || true)/Steady.app}
if [[ ! -d "$bundle" ]]; then
  echo "Package Steady.app first: mise run desktop:package" >&2
  exit 2
fi
device_type=${1:-com.apple.CoreSimulator.SimDeviceType.iPhone-17}
runtime=${2:-$(xcrun simctl list runtimes ios -j | node -e '
  const { runtimes } = JSON.parse(require("fs").readFileSync(0, "utf8"))
  console.log(runtimes.filter((runtime) => runtime.isAvailable).at(-1).identifier)')}
output=$(mktemp -d "${TMPDIR:-/tmp}/steady-mobile-sync.XXXXXXXX")
# The iPhone's own link to the stand, which the check can take down without the Mac's.
node "$root/tooling/device-link.mjs" "$STEADY_API_KEY_FILE" "$STEADY_API_CA_FILE" \
  "$STEADY_SSO_ORIGIN" "$STEADY_FOCUS_ORIGIN" "$STEADY_SYNC_ORIGIN" >"$output/link.txt" &
export STEADY_IPHONE_LINK=$!
device=$(xcrun simctl create "Steady sync smoke" "$device_type" "$runtime")
cleanup() {
  kill "$STEADY_IPHONE_LINK" 2>/dev/null || true
  xcrun simctl shutdown "$device" >/dev/null 2>&1 || true
  xcrun simctl delete "$device"
}
trap cleanup EXIT
for ((i=0; i<50; i++)); do
  [[ $(wc -l <"$output/link.txt") -ge 3 ]] && break
  sleep 0.1
done
{ read -r EXPO_PUBLIC_STEADY_SSO_ORIGIN; read -r EXPO_PUBLIC_STEADY_FOCUS_ORIGIN
  read -r EXPO_PUBLIC_STEADY_SYNC_ORIGIN; } <"$output/link.txt"
export EXPO_PUBLIC_STEADY_SSO_ORIGIN EXPO_PUBLIC_STEADY_FOCUS_ORIGIN EXPO_PUBLIC_STEADY_SYNC_ORIGIN
test -n "$EXPO_PUBLIC_STEADY_SYNC_ORIGIN"
echo "iOS build log and test results: $output"
xcrun simctl boot "$device"
xcrun simctl bootstatus "$device" -b >/dev/null
xcrun simctl keychain "$device" add-root-cert "$STEADY_API_CA_FILE"

focus_sql() {
  docker exec "$STEADY_POSTGRES_CONTAINER" psql -X -q -tA -v ON_ERROR_STOP=1 -U focus -d focus -c "$1"
}
today=$(date +%F)
add_task() {
  local task occurrence
  task=$(uuidgen | tr '[:upper:]' '[:lower:]')
  occurrence=$(uuidgen | tr '[:upper:]' '[:lower:]')
  focus_sql "INSERT INTO tasks (id, owner_id, title) VALUES ('$task', '$1', '$2');
    INSERT INTO task_occurrences (id, task_id, owner_id, scheduled_on)
    VALUES ('$occurrence', '$task', '$1', '$today');"
}
maestro_flow() {
  maestro --device "$device" test --format junit --output "$output/$1.xml" \
    --test-output-dir "$output/$1" \
    -e "STEADY_TEST_EMAIL=$STEADY_TEST_EMAIL" -e "STEADY_TEST_PASSWORD=$STEADY_TEST_PASSWORD" \
    "$mobile/tooling/$1.yaml"
}

mise exec -- pnpm -C "$mobile" exec expo prebuild --platform ios --no-install
(cd "$mobile/ios" && pod install) >"$output/pods.log" 2>&1
NODE_ENV=production mise exec -- xcodebuild -workspace "$mobile/ios/Steady.xcworkspace" \
  -scheme Steady -configuration Release -destination "id=$device" \
  -derivedDataPath "$output/build" ONLY_ACTIVE_ARCH=YES build >"$output/build.log" 2>&1
mv "$output/build/Build/Products/Release-iphonesimulator/Steady.app" "$output/Steady.app"
rm -rf "$output/build"
app="$output/Steady.app"
test -s "$app/main.jsbundle"
xcrun simctl install "$device" "$app"

add_task "$STEADY_TEST_ACCOUNT_ID" 'Задача A с Focus'
add_task "$STEADY_TEST_ACCOUNT_ID_B" 'Задача B с Focus'
maestro_flow task-sync
add_task "$STEADY_TEST_ACCOUNT_ID" 'Вторая задача A'
maestro_flow task-sync-live
(cd "$desktop" && STEADY_DESKTOP_BUNDLE="$bundle" STEADY_SIMULATOR="$device" \
  STEADY_MAESTRO_OUTPUT="$output" STEADY_MAESTRO_FLOWS="$mobile/tooling" \
  node --no-warnings tooling/cross-device-smoke.mjs)

# Nothing answers on the stand addresses any more, as without a network.
for origin in "$STEADY_SSO_ORIGIN" "$STEADY_FOCUS_ORIGIN" "$STEADY_SYNC_ORIGIN"; do
  port=${origin##*:}
  port=${port%%/*}
  listeners=$(lsof -t -iTCP:"$port" -sTCP:LISTEN || true)
  [[ -z "$listeners" ]] || kill $listeners
done
maestro_flow task-sync-offline
xcrun simctl io "$device" screenshot "$output/steady.png" || true
echo 'Today on iOS received account tasks and marks from the Mac live through PowerSync, showed delivery states until its offline and signed-out changes reached the Mac, kept a mark of A for A across B, and kept the tasks offline after a restart.'
