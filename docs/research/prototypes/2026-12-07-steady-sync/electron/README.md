# PowerSync in Electron smoke test

This smoke test runs on macOS ARM64 with Electron 45.6.1, bundled Node 24.23.0, PowerSync Node SDK 1.4.0, PowerSync Common SDK 2.5.1 and the stock better-sqlite3 13.2.0 Node-API prebuild. The ASAR packer is pinned to 4.3.4. A native rebuild was unnecessary on the tested runtime. [Electron native modules](https://www.electronjs.org/docs/latest/tutorial/using-native-node-modules)

Run with Node.js 22.12.0 or later and npm:

```sh
npm ci
./node_modules/.bin/install-electron
npm run smoke
npm ci --prefix tools
./package-smoke.sh
```

If the Electron installer download stalls, use the same official asset and verify it with the npm package's checksum manifest:

```sh
asset=electron-v45.6.1-darwin-arm64.zip
mkdir -p .cache/electron node_modules/electron/dist
curl -fLsS --max-time 180 \
  "https://github.com/electron/electron/releases/download/v45.6.1/$asset" \
  -o ".cache/electron/$asset"
node -e '
  const fs = require("node:fs");
  const { createHash } = require("node:crypto");
  const name = process.argv[1];
  const expected = require("./node_modules/electron/checksums.json")[name];
  const actual = createHash("sha256").update(fs.readFileSync(".cache/electron/" + name)).digest("hex");
  if (!expected || expected !== actual) throw new Error("Electron checksum mismatch");
' "$asset" &&
ditto -x -k ".cache/electron/$asset" node_modules/electron/dist &&
printf '%s' 'Electron.app/Contents/MacOS/Electron' > node_modules/electron/path.txt
```

The smoke opens a hidden, sandboxed and context-isolated BrowserWindow. The renderer invokes a named preload method and confirms browser code has no `require` or `process` global. Electron main commits a result and a matching `localOnly` outbox row in one PowerSync SQLite transaction. The watcher pushes the joined committed data back through Electron IPC, and an intentionally failed write leaves no partial rows. Closing and reopening the database preserves the committed pair. The process prints `PASS` and removes the scratch database on success.

The packaged run creates `output/SteadySmoke.app` and runs it in place. It uses an ad-hoc Electron executable and checks a real ASAR package, with the worker entrypoint and native binaries on physical paths under `app.asar.unpacked`. Using the default worker initially failed at native SQLite extension loading because it passed a virtual ASAR path to `dlopen`. The package script expects a fresh output path. The test uses an isolated scratch Electron profile and native workers, and starts no backend service. The fixture covers IPC and local persistence. Code signing, notarization, a Vite or Electron Builder pipeline, and live service replication are outside its scope. [Electron ASAR archives](https://www.electronjs.org/docs/latest/tutorial/asar-archives)
