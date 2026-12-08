// Disposable native IPC smoke test. No account data or network service.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { app, BrowserWindow, ipcMain, net, protocol } from 'electron';
import { PowerSyncDatabase, Schema, Table, column } from '@powersync/node';

const dataDir = mkdtempSync(join(tmpdir(), 'steady-electron-smoke-'));
const sessionDir = join(dataDir, 'session');
mkdirSync(sessionDir);
app.setPath('userData', dataDir);
app.setPath('sessionData', sessionDir);
app.commandLine.appendSwitch('disable-background-networking');
app.on('window-all-closed', () => {});

const protocolName = 'steady-smoke';
const origin = protocolName + '://app';
protocol.registerSchemesAsPrivileged([{ scheme: protocolName, privileges: { standard: true, secure: true } }]);
const assetPaths = new Set(['/index.html', '/renderer.js']);
const preload = join(import.meta.dirname, 'preload.cjs');
const watchdog = setTimeout(() => {
  console.error('Timed out waiting for Electron smoke test');
  app.exit(1);
}, 25_000);
const schema = new Schema({
  local_results: new Table({ label: column.text }, { localOnly: true }),
  outbox: new Table({ result_id: column.text }, { localOnly: true }),
});
let db;
let window;
const watcher = new AbortController();
const snapshots = [];
const historySql = `
  SELECT local_results.id, local_results.label, outbox.id AS command_id
  FROM local_results LEFT JOIN outbox ON outbox.result_id = local_results.id
  ORDER BY local_results.label
`;
const log = (name, data = {}) => console.log(JSON.stringify({ name, ...data }));

const unpacked = join(process.resourcesPath, 'app.asar.unpacked');
const openUnpackedWorker = (_defaultURL, options) => new Worker(join(unpacked, 'worker.mjs'), {
  ...options,
  workerData: {
    extensionPath: join(unpacked, 'node_modules', '@powersync', 'node', 'lib', 'libpowersync_aarch64.macos.dylib'),
  },
});
const open = () => new PowerSyncDatabase({
  schema,
  database: {
    dbFilename: 'command-test.sqlite',
    dbLocation: dataDir,
    readWorkerCount: 1,
    implementation: { type: 'better-sqlite3' },
    ...(app.getAppPath().endsWith('app.asar') ? { openWorker: openUnpackedWorker } : {}),
  },
});

function checkSender(event) {
  assert.equal(event.sender, window.webContents);
  assert.ok(event.senderFrame);
  assert.equal(event.senderFrame.origin, origin);
  assert.equal(event.senderFrame.parent, null);
}

ipcMain.handle('experiment:record', async (event, label, abortAfterResult) => {
  checkSender(event);
  assert.ok(typeof label === 'string' && label.length > 0 && label.length <= 80);
  assert.ok(typeof abortAfterResult === 'boolean');
  const id = randomUUID();
  const commandId = randomUUID();
  try {
    await db.writeTransaction(async (tx) => {
      await tx.execute('INSERT INTO local_results(id, label) VALUES (?, ?)', [id, label]);
      if (abortAfterResult) throw new Error('intentional rollback');
      await tx.execute('INSERT INTO outbox(id, result_id) VALUES (?, ?)', [commandId, id]);
    });
    return { id, commandId };
  } catch (error) {
    if (abortAfterResult && error.message === 'intentional rollback') return { rolledBack: true };
    throw error;
  }
});
ipcMain.handle('experiment:list', (event) => {
  checkSender(event);
  return db.getAll(historySql);
});

void run();

async function run() {
  try {
    log('waiting for Electron ready');
    await app.whenReady();
    log('Electron ready');
    // A hidden window and an isolated scratch profile keep the smoke out of normal app state.
    app.setActivationPolicy('accessory');
    protocol.handle(protocolName, (request) => {
      const url = new URL(request.url);
      if (url.host !== 'app' || !assetPaths.has(url.pathname) || url.search) return new Response(null, { status: 404 });
      return net.fetch(pathToFileURL(join(import.meta.dirname, url.pathname.slice(1))).href);
    });
    window = new BrowserWindow({
      show: false,
      webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    window.webContents.on('preload-error', (_event, filename, error) => console.error('Preload error', filename, error));
    window.webContents.on('render-process-gone', (_event, details) => console.error('Renderer exited', details));
    log('loading hidden window');
    await window.loadURL(origin + '/index.html');
    log('hidden window loaded');
    assert.equal(window.isVisible(), false);
    db = open();
    log('opening SQLite');
    await db.init();
    log('SQLite ready');
    const worker = await db.get('SELECT node_thread_id() AS thread, sqlite_version() AS sqlite, powersync_rs_version() AS core');
    assert.ok(worker.thread > 0);
    const require = createRequire(import.meta.url);
    log('runtime', {
      electron: process.versions.electron,
      node: process.versions.node,
      napi: process.versions.napi,
      modules: process.versions.modules,
      powersync: require('@powersync/node/package.json').version,
      sqliteDriver: require('better-sqlite3/package.json').version,
      arm: process.arch,
      packaged: app.isPackaged,
      asar: app.getAppPath().endsWith('app.asar'),
      ...(worker ?? {}),
    });

    const { promise: started, resolve: ready, reject: fail } = Promise.withResolvers();
    db.watch(historySql, [], {
      onResult(result) {
        const rows = result.rows?._array ?? [];
        snapshots.push(rows);
        window.webContents.send('experiment:changed', rows);
        ready();
      },
      onError(error) { fail(error); },
    }, { signal: watcher.signal, throttleMs: 0 });
    await started;
    assert.deepEqual(snapshots, [[]]);

    // Test driver only. The page uses its preload surface for all database access.
    const result = await window.webContents.executeJavaScript('window.runSmoke()');
    assert.equal(result.requireType, 'undefined');
    assert.equal(result.processType, 'undefined');
    assert.equal(result.rolledBack, true);
    assert.equal(result.history.length, 1);
    assert.equal(result.history[0].id, result.committed.id);
    assert.equal(result.history[0].command_id, result.committed.commandId);
    assert.deepEqual(result.pushed, result.history);
    assert.ok(snapshots.every((rows) => rows.every((r) => r.command_id && r.label !== 'rollback fixture')));
    assert.equal(await db.getNextCrudTransaction(), null);
    log('renderer invoke, rollback, and watcher push', result);

    watcher.abort();
    await db.close();
    db = open();
    log('opening SQLite');
    await db.init();
    log('SQLite ready');
    const reopened = await window.webContents.executeJavaScript('window.steadySmoke.list()');
    assert.deepEqual(reopened, result.history);
    assert.equal(await db.getNextCrudTransaction(), null);
    log('reopened same WAL-backed database through IPC', { reopened });
    log('PASS');
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    watcher.abort();
    if (db?.ready) await db.close();
    if (window && !window.isDestroyed()) window.destroy();
    clearTimeout(watchdog);
    if (!process.exitCode) rmSync(dataDir, { recursive: true, force: true });
    app.exit(process.exitCode ?? 0);
  }
}
