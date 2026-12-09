#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 3 || ( "$1" != ios && "$1" != android ) ]]; then
  echo 'Usage: mise run mobile:smoke:release <ios|android> <device> <Steady.app|Steady.apk>' >&2
  exit 2
fi

platform=$1
device=$2
artifact=$3
app_id=app.steady.mobile
if [[ "$artifact" != /* ]]; then artifact="$PWD/$artifact"; fi

case "$platform" in
  ios)
    if [[ "$artifact" != *.app || ! -s "$artifact/main.jsbundle" ]]; then
      echo "Expected an iOS Simulator .app with an embedded main.jsbundle: $artifact" >&2
      exit 2
    fi
    if [[ "$(plutil -extract CFBundleIdentifier raw -o - "$artifact/Info.plist")" != "$app_id" ]]; then
      echo "Expected iOS bundle identifier $app_id" >&2
      exit 2
    fi
    ;;
  android)
    if [[ "$artifact" != *.apk || ! -f "$artifact" ]] ||
      ! bundle_bytes=$(unzip -p "$artifact" 'assets/index.android.bundle' | wc -c) ||
      [[ "$bundle_bytes" -eq 0 ]]; then
      echo "Expected an Android APK with an embedded index.android.bundle: $artifact" >&2
      exit 2
    fi
    ;;
esac

if ! command -v maestro >/dev/null; then
  echo 'Maestro is required. Install Maestro 2.13.0 and add it to PATH.' >&2
  exit 2
fi

metro_port=${STEADY_MOBILE_METRO_PORT:-8081}
metro_status=$(curl --silent --fail --noproxy '*' --max-time 2 "http://127.0.0.1:$metro_port/status" || true)
if [[ "$metro_status" == 'packager-status:running' ]]; then
  echo "Stop Metro on port $metro_port before running the release smoke test." >&2
  exit 2
fi

tooling_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
output_root=${STEADY_MOBILE_SMOKE_OUTPUT:-"$tooling_dir/../test-results/release"}
mkdir -p "$output_root"
output=$(mktemp -d "$output_root/$platform.XXXXXX")
printf '%s\n' "$artifact" > "$output/artifact-path.txt"
printf 'Build: %s\nTest results: %s\n' "$artifact" "$output"

if [[ "$platform" == ios ]]; then
  xcrun simctl install "$device" "$artifact"
else
  adb -s "$device" install -r "$artifact"
  installed=$(adb -s "$device" shell pm path "$app_id" | tr -d '\r' | sed -n 's/^package:\(.*\/base\.apk\)$/\1/p')
  if [[ -z "$installed" ]]; then
    echo "Expected $app_id to be installed by the supplied APK" >&2
    exit 1
  fi
  expected_digest=$(shasum -a 256 "$artifact" | awk '{print $1}')
  installed_digest=$(adb -s "$device" shell sha256sum "$installed" | awk '{print $1}')
  if [[ "$installed_digest" != "$expected_digest" ]]; then
    echo "The installed $app_id does not match the supplied APK" >&2
    exit 1
  fi
fi

result=0
maestro --device "$device" test --format junit --output "$output/junit.xml" \
  --test-output-dir "$output/maestro" "$tooling_dir/release-readiness.yaml" || result=$?

if [[ "$platform" == ios ]]; then
  xcrun simctl io "$device" screenshot "$output/steady.png" || true
else
  adb -s "$device" exec-out screencap -p > "$output/steady.png" || true
fi
exit "$result"
