import { join } from 'node:path'
import { Worker } from 'node:worker_threads'

import type { WorkerOpener } from '@powersync/node'
import { app } from 'electron'

// dlopen and worker scripts need physical paths outside app.asar.
export const openPowerSyncWorker: WorkerOpener = (_defaultScript, options) => {
  const extension = `libpowersync_${process.arch === 'arm64' ? 'aarch64' : 'x64'}.macos.dylib`
  const extensionPath = app.isPackaged
    ? join(process.resourcesPath, 'powersync', extension)
    : join(app.getAppPath(), 'node_modules/@powersync/node/lib', extension)
  // The bundled entry lives next to the main bundle: out/main/powersync-worker.js.
  const script = join(__dirname, 'powersync-worker.js').replace(
    /([/\\])app\.asar([/\\])/,
    '$1app.asar.unpacked$2',
  )
  return new Worker(script, { ...options, workerData: { extensionPath } })
}
