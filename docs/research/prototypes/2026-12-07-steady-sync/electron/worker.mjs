import { workerData } from 'node:worker_threads';
import { startPowerSyncWorker } from '@powersync/node/worker.js';

startPowerSyncWorker({ extensionPath: () => workerData.extensionPath });
