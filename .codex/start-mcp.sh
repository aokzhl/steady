#!/bin/sh
set -eu

# GUI clients may start Codex without the interactive shell's PATH.
export PATH="$PATH:$HOME/.local/bin:$HOME/.maestro/bin"

if [ "$1" = maestro ] && [ "$(uname -s)" = Darwin ]; then
  if [ -z "${JAVA_HOME:-}" ]; then
    java_home=$(/usr/libexec/java_home -v 17 2>/dev/null || true)
    if [ -n "$java_home" ]; then
      export JAVA_HOME="$java_home"
      export PATH="$JAVA_HOME/bin:$PATH"
    fi
  fi

  android_sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}
  if [ -d "$android_sdk" ]; then
    export ANDROID_HOME="$android_sdk"
    export PATH="$android_sdk/platform-tools:$PATH"
  fi

  # The system selection may be Command Line Tools even with Xcode installed.
  if [ -z "${DEVELOPER_DIR:-}" ] && ! xcrun --find simctl >/dev/null 2>&1; then
    xcode_app=$(mdfind 'kMDItemCFBundleIdentifier == "com.apple.dt.Xcode"' | head -n 1)
    if [ -n "$xcode_app" ] && [ -d "$xcode_app/Contents/Developer" ]; then
      export DEVELOPER_DIR="$xcode_app/Contents/Developer"
    fi
  fi
fi

exec mise exec -- "$@"
