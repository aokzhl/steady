#!/usr/bin/env bash
set -euo pipefail

# Run through `mise run mobile:auth-smoke`, optionally passing a simulator device type and
# runtime from "xcrun simctl list".
if [[ $# -gt 2 || -z ${STEADY_TEST_ACCOUNT_ID_B:-} ]]; then
  echo 'Usage: mise run mobile:auth-smoke [<device type> <runtime>]' >&2
  exit 2
fi

umask 077
export DEVELOPER_DIR=${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}
export MISE_TRUSTED_CONFIG_PATHS="$PWD"
export EXPO_PUBLIC_STEADY_SSO_ORIGIN="$STEADY_SSO_ORIGIN"
export EXPO_PUBLIC_STEADY_FOCUS_ORIGIN="$STEADY_FOCUS_ORIGIN"
root=$PWD
mobile="$root/frontend/apps/mobile"
output=$(mktemp -d "${TMPDIR:-/tmp}/steady-mobile-auth.XXXXXXXX")
device_type=${1:-com.apple.CoreSimulator.SimDeviceType.iPhone-17}
runtime=${2:-$(xcrun simctl list runtimes ios -j | node -e '
  const { runtimes } = JSON.parse(require("fs").readFileSync(0, "utf8"))
  console.log(runtimes.filter((runtime) => runtime.isAvailable).at(-1).identifier)')}
device=$(xcrun simctl create "Steady auth smoke" "$device_type" "$runtime")
cleanup() {
  xcrun simctl shutdown "$device" >/dev/null 2>&1 || true
  xcrun simctl delete "$device"
}
trap cleanup EXIT
echo "iOS build log and test results: $output"
xcrun simctl boot "$device"
xcrun simctl bootstatus "$device" -b >/dev/null
xcrun simctl keychain "$device" add-root-cert "$STEADY_API_CA_FILE"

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
PYTHONPATH="$root/backend/services/sso/src" "$root/backend/services/sso/.venv/bin/python" \
  "$mobile/tooling/check-server-sessions.py" \
  maestro --device "$device" test --format junit --output "$output/junit.xml" \
  --test-output-dir "$output/maestro" \
  -e "STEADY_TEST_EMAIL=$STEADY_TEST_EMAIL" -e "STEADY_TEST_EMAIL_B=$STEADY_TEST_EMAIL_B" \
  -e "STEADY_TEST_PASSWORD=$STEADY_TEST_PASSWORD" -e "STEADY_TEST_PASSWORD_B=$STEADY_TEST_PASSWORD_B" \
  -e "STEADY_TEST_ACCOUNT_ID=$STEADY_TEST_ACCOUNT_ID" -e "STEADY_TEST_ACCOUNT_ID_B=$STEADY_TEST_ACCOUNT_ID_B" \
  "$mobile/tooling/auth.yaml"

# Optional real-clock check. Two cold starts also exercise storage of the rotated pair.
if [[ ${STEADY_MOBILE_VERIFY_REFRESH:-0} == 1 ]]; then
  xcrun simctl terminate "$device" app.steady.mobile
  echo 'Waiting for the ten-minute access token to expire.'
  sleep 601
  maestro --device "$device" test --format junit --output "$output/refresh.xml" \
    --test-output-dir "$output/refresh" \
    -e "ACCOUNT_EMAIL=$STEADY_TEST_EMAIL" -e "ACCOUNT_ID=$STEADY_TEST_ACCOUNT_ID" \
    "$mobile/tooling/auth-restore.yaml"
fi
