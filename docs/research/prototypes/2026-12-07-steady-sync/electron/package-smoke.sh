#!/bin/bash
set -euo pipefail
root="$(pwd -P)"
stage="$(mktemp -d "$root/.package-stage.XXXXXX")"
trap 'rm -rf -- "$stage"' EXIT
bundle="$root/output/SteadySmoke.app"
mkdir -p "$root/output"
test ! -e "$bundle"
ditto "$root/node_modules/electron/dist/Electron.app" "$bundle"
mv "$bundle/Contents/MacOS/Electron" "$bundle/Contents/MacOS/SteadySmoke"
plutil -replace CFBundleExecutable -string SteadySmoke "$bundle/Contents/Info.plist"
plutil -replace CFBundleName -string SteadySmoke "$bundle/Contents/Info.plist"
plutil -replace CFBundleIdentifier -string local.steady.powersync-smoke "$bundle/Contents/Info.plist"
cp package.json main.mjs worker.mjs preload.cjs index.html renderer.js "$stage"
while IFS= read -r dependency; do
  if [[ "$dependency" != "$root/node_modules/"* ]]; then
    continue
  fi
  relative="${dependency#"$root/"}"
  mkdir -p "$stage/$(dirname "$relative")"
  ditto "$dependency" "$stage/$relative"
done < <(npm ls --omit=dev --parseable)
"$root/tools/node_modules/.bin/asar" pack "$stage" "$bundle/Contents/Resources/app.asar" --unpack-dir node_modules --unpack worker.mjs
test -e "$bundle/Contents/Resources/app.asar.unpacked/worker.mjs"
test -e "$bundle/Contents/Resources/app.asar.unpacked/node_modules/@powersync/node/lib/libpowersync_aarch64.macos.dylib"
test -e "$bundle/Contents/Resources/app.asar.unpacked/node_modules/better-sqlite3/prebuilds/darwin-arm64.node"
"$bundle/Contents/MacOS/SteadySmoke"
