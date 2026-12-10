import { workerData } from 'node:worker_threads'

import { startPowerSyncWorker } from '@powersync/node/worker.js'

// The packaged app passes a physical path: dlopen cannot read the SQLite extension from app.asar.
startPowerSyncWorker({
  extensionPath: () => (workerData as { extensionPath: string }).extensionPath,
})
