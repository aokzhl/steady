// Disposable loopback experiment. Uses a real PowerSync service, PostgreSQL WAL, and two Node SDK clients.
import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { finished } from 'node:stream/promises';
import { column, createConsoleLogger, LogLevels, PowerSyncDatabase, Schema, Table } from '@powersync/node';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

const run = await mkdtemp(resolve(tmpdir(), 'steady-powersync-live-run-'));
const keepRun = process.env.PS_KEEP_RUN === '1';
const interrupt = new AbortController();
process.once('SIGINT', () => interrupt.abort(new Error('Interrupted by SIGINT')));
process.once('SIGTERM', () => interrupt.abort(new Error('Interrupted by SIGTERM')));
const start = performance.now();
const log = (name, data = {}) => console.log(JSON.stringify({ ms: Math.round(performance.now() - start), name, ...data }));
const pgLog = createWriteStream(resolve(run, 'postgres.log'));
const svcLog = createWriteStream(resolve(run, 'service.log'));
const sourcePassword = randomBytes(16).toString('hex');
const jwtKey = randomBytes(32);
const account = randomUUID();
const otherAccount = randomUUID();
let pgPort;
let svcPort;
let postgres;
let pool;
let service;
let app;
let a;
let b;

const schema = new Schema({
  results: new Table({ account_id: column.text, label: column.text, last_operation_id: column.text }),
  priority_results: new Table({ account_id: column.text, label: column.text, last_operation_id: column.text }),
  local_results: new Table({ label: column.text }, { localOnly: true }),
  outbox: new Table({ result_id: column.text, label: column.text, attempts: column.integer }, { localOnly: true }),
});
const ids = {
  baseline: randomUUID(),
  private: randomUUID(),
  managedHead: randomUUID(),
  managedLater: randomUUID(),
  managedRemote: randomUUID(),
  highDelete: randomUUID(),
  highInsert: randomUUID(),
  highInsertCombined: randomUUID(),
  combinedNormal: randomUUID(),
  localHead: randomUUID(),
  localLater: randomUUID(),
  localRemote: randomUUID(),
  localFirstCommand: randomUUID(),
  localSecondCommand: randomUUID(),
};
const faults = new Map();
const attempts = [];
const checkpoints = process.env.PS_CHECKPOINT_MODE ?? 'legacy';
const sqlite = process.env.PS_SQLITE_DRIVER ?? 'node:sqlite';
const open = (file) => new PowerSyncDatabase({
  schema,
  database: {
    dbFilename: file,
    dbLocation: run,
    implementation: { type: sqlite },
  },
  logger: createConsoleLogger({ minLevel: LogLevels.error }),
});

function tokenFor(subject) {
  const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const header = encode({ alg: 'HS256', typ: 'JWT', kid: 'lab' });
  const body = encode({ sub: subject, aud: 'steady-lab', iat: now, exp: now + 3600 });
  return [header, body, createHmac('sha256', jwtKey).update(header + '.' + body).digest('base64url')].join('.');
}

const credential = async () => ({ endpoint: 'http://127.0.0.1:' + svcPort, token: tokenFor(account) });
const send = (operation) => fetch('http://127.0.0.1:' + app.address().port + '/result', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(operation),
  signal: AbortSignal.timeout(2000),
});
const rows = (db, table = 'results') => db.getAll('SELECT id,label FROM ' + table + ' ORDER BY label');
const visible = async (db, id, table = 'results') => (await db.getAll('SELECT id FROM ' + table + ' WHERE id = ?', [id])).length === 1;
const txHead = async (db) => (await db.getNextCrudTransaction())?.crud.map(({ id, table }) => ({ id, table })) ?? [];
const displayedResults = (db) => db.getAll(`
  SELECT id, label FROM results
  UNION ALL
  SELECT id, label FROM local_results WHERE NOT EXISTS (SELECT 1 FROM results WHERE results.id = local_results.id)
  ORDER BY label
`);
const routerState = async () => (await pool.query('SELECT label FROM results WHERE account_id=$1 ORDER BY label', [account])).rows.map(({ label }) => label);
const at = (id) => attempts.filter((attempt) => attempt.id === id);
const payload = (id, label, requestedOperationId = id, table = 'results') => ({ id, label, operationId: requestedOperationId, table });

async function until(description, condition, timeout = 12_000) {
  const deadline = performance.now() + timeout;
  while (performance.now() < deadline) {
    interrupt.signal.throwIfAborted();
    if (await condition()) return;
    if (service?.exitCode !== null && service?.exitCode !== undefined) throw new Error('PowerSync exited; see ' + resolve(run, 'service.log'));
    await sleep(40);
  }
  throw new Error('Timeout waiting for ' + description);
}

async function isolatedPort() {
  const listener = createTcpServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise((done) => listener.close(done));
  return port;
}

async function writeResult(operation) {
  const { id, label, operationId, table } = operation;
  assert.ok(table === 'results' || table === 'priority_results');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const accepted = await client.query(
      'INSERT INTO receipts (account_id, operation_id, result_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING operation_id',
      [account, operationId, id]
    );
    if (accepted.rowCount) {
      await client.query('INSERT INTO ' + table + ' (id, account_id, label, last_operation_id) VALUES ($1,$2,$3,$4)', [id, account, label, operationId]);
    }
    const receipt = (await client.query('SELECT result_id FROM receipts WHERE account_id=$1 AND operation_id=$2', [account, operationId])).rows[0];
    assert.equal(receipt.result_id, id);
    await client.query('COMMIT');
    return { accepted: Boolean(accepted.rowCount), id, operationId };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function startTestServices() {
  pgPort = await isolatedPort();
  svcPort = await isolatedPort();
  log('run', { path: run, pgPort, svcPort, runtime: process.version, checkpoints, sqlite });
  postgres = new EmbeddedPostgres({
    databaseDir: resolve(run, 'pgdata'),
    user: 'lab',
    password: sourcePassword,
    authMethod: 'scram-sha-256',
    port: pgPort,
    persistent: true,
    initdbFlags: ['--locale=C', '--encoding=UTF8', '--no-sync'],
    postgresFlags: ['-c', 'listen_addresses=127.0.0.1', '-c', 'unix_socket_directories=', '-c', 'wal_level=logical'],
    onLog: (message) => pgLog.write(String(message) + '\n'),
    onError: (error) => pgLog.write(String(error) + '\n'),
  });
  await postgres.initialise();
  await postgres.start();
  await postgres.createDatabase('source');
  await postgres.createDatabase('storage');
  const uri = (db) => 'postgresql://lab:' + sourcePassword + '@127.0.0.1:' + pgPort + '/' + db;
  pool = new pg.Pool({ connectionString: uri('source') });
  await pool.query(`
    CREATE TABLE results (id uuid PRIMARY KEY, account_id uuid NOT NULL, label text NOT NULL, last_operation_id uuid);
    CREATE TABLE priority_results (LIKE results INCLUDING ALL);
    CREATE TABLE receipts (account_id uuid NOT NULL, operation_id uuid NOT NULL, result_id uuid NOT NULL, PRIMARY KEY(account_id, operation_id));
    CREATE PUBLICATION powersync FOR TABLE results, priority_results;
  `);
  await pool.query('INSERT INTO results (id, account_id, label) VALUES ($1,$2,$3),($4,$5,$6)', [ids.baseline, account, 'baseline', ids.private, otherAccount, 'other account']);
  await pool.query('INSERT INTO priority_results (id, account_id, label) VALUES ($1,$2,$3)', [ids.highDelete, account, 'priority zero delete target']);
  log('source initialized', (await pool.query('SELECT version(), current_setting(\'wal_level\') AS wal_level')).rows[0]);
  const config = {
    replication: { connections: [{ type: 'postgresql', uri: uri('source'), sslmode: 'disable' }] },
    storage: { type: 'postgresql', uri: uri('storage'), sslmode: 'disable' },
    port: svcPort,
    client_auth: {
      audience: ['steady-lab'],
      jwks: { keys: [{ kty: 'oct', kid: 'lab', alg: 'HS256', k: jwtKey.toString('base64url'), use: 'sig' }] },
    },
    sync_config: {
      content: `config:
  edition: 3
streams:
  normal:
    auto_subscribe: true
    query: SELECT * FROM results WHERE account_id = auth.user_id()
  urgent:
    auto_subscribe: true
    priority: 0
    query: SELECT * FROM priority_results WHERE account_id = auth.user_id()
`,
    },
    telemetry: { disable_telemetry_sharing: true },
    system: { logging: { level: 'info', format: 'text' } },
  };
  await writeFile(resolve(run, 'powersync.json'), JSON.stringify(config, null, 2), { mode: 0o600 });
  service = spawn(process.execPath, [
    '--import', resolve('loopback.mjs'),
    resolve('node_modules/@powersync/service-image/lib/entry.js'),
    'start', '-c', resolve(run, 'powersync.json'),
  ], {
    cwd: run,
    env: { NODE_ENV: 'production', PATH: process.env.PATH ?? '/usr/bin:/bin', TMPDIR: run },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  service.stdout.pipe(svcLog, { end: false });
  service.stderr.pipe(svcLog, { end: false });
  service.once('error', (error) => svcLog.write(String(error) + '\n'));
  app = createServer(async (request, response) => {
    try {
      let text = '';
      for await (const chunk of request) text += chunk;
      const operation = JSON.parse(text);
      const fault = faults.get(operation.id);
      if (fault === '503') {
        attempts.push({ ...operation, outcome: '503 before commit' });
        response.writeHead(503).end();
        return;
      }
      const receipt = await writeResult(operation);
      if (fault === 'lose ACK') {
        faults.delete(operation.id);
        attempts.push({ ...operation, outcome: 'commit then lose ACK' });
        response.destroy();
        return;
      }
      attempts.push({ ...operation, outcome: receipt.accepted ? 'commit and ACK' : 'same receipt and ACK' });
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(receipt));
    } catch (error) {
      log('backend error', { error: String(error) });
      response.writeHead(500).end();
    }
  }).listen(0, '127.0.0.1');
  await once(app, 'listening');
  await until('PowerSync readiness', async () => {
    try {
      const response = await fetch('http://127.0.0.1:' + svcPort + '/probes/readiness', { signal: AbortSignal.timeout(250) });
      await response.arrayBuffer();
      return response.ok;
    } catch {
      return false;
    }
  }, 18_000);
}

const managedConnector = {
  fetchCredentials: credential,
  async uploadData(db) {
    const transaction = await db.getNextCrudTransaction();
    if (!transaction) return;
    // Every test transaction inserts one immutable result. The existing row ID is its retry key.
    for (const item of transaction.crud) {
      const response = await send(payload(item.id, item.opData.label, item.id, item.table));
      if (!response.ok) throw new Error('Focus API HTTP ' + response.status);
      assert.equal((await response.json()).operationId, item.id);
    }
    await transaction.complete();
  },
};
const put = (db, id, label) => db.execute('INSERT INTO results(id,account_id,label) VALUES (?, ?, ?)', [id, account, label]);
const syncOptions = { retryDelayMs: 180, crudUploadThrottleMs: 30, checkpointMode: checkpoints };
const connect = (db, connector) => db.connect(connector, syncOptions);

async function managedQueue() {
  a = open('managed-a.sqlite');
  b = open('managed-b.sqlite');
  await Promise.all([connect(a, managedConnector), connect(b, managedConnector)]);
  await until('both seeded replicas', async () =>
    await visible(a, ids.baseline) && await visible(b, ids.baseline) && await visible(a, ids.highDelete, 'priority_results')
  );
  assert.equal(await visible(a, ids.private), false);
  assert.equal(await visible(b, ids.private), false);
  log('both clients synced initial account', { a: await rows(a), b: await rows(b), aClientId: await a.getClientId(), bClientId: await b.getClientId() });

  faults.set(ids.managedHead, '503');
  await put(a, ids.managedHead, 'A managed head');
  await put(a, ids.managedLater, 'A managed later');
  await until('first head 503', () => at(ids.managedHead).length > 0);
  await put(b, ids.managedRemote, 'B unrelated result committed');
  await until('B receives its server-confirmed result', async () => (await at(ids.managedRemote).length > 0) &&
    (await txHead(b)).length === 0 && (await b.get('SELECT last_operation_id FROM results WHERE id = ?', [ids.managedRemote])).last_operation_id === ids.managedRemote
  );
  await pool.query('DELETE FROM priority_results WHERE id=$1', [ids.highDelete]);
  await pool.query('INSERT INTO priority_results (id,account_id,label) VALUES ($1,$2,$3)', [ids.highInsert, account, 'priority zero insertion']);
  await until('B applies priority-zero-only insert and delete', async () =>
    await visible(b, ids.highInsert, 'priority_results') && !await visible(b, ids.highDelete, 'priority_results')
  );
  await sleep(450);
  log('managed mode, priority-zero-only checkpoint while head fails', {
    aHigh: await rows(a, 'priority_results'), bHigh: await rows(b, 'priority_results'),
  });
  await pool.query(`
    WITH normal AS (INSERT INTO results (id,account_id,label) VALUES ($1,$2,'normal result in mixed-priority commit'))
    INSERT INTO priority_results (id,account_id,label) VALUES ($3,$2,'priority zero result in mixed-priority commit')
  `, [ids.combinedNormal, account, ids.highInsertCombined]);
  await until('A applies priority-zero portion of mixed checkpoint', () => visible(a, ids.highInsertCombined, 'priority_results'));
  assert.equal(await visible(a, ids.combinedNormal), false);
  assert.equal(await visible(a, ids.managedRemote), false);
  assert.equal(at(ids.managedLater).length, 0);
  assert.ok(at(ids.managedHead).length >= 2);
  assert.equal(await visible(a, ids.highDelete, 'priority_results'), true);
  log('managed mode, normal delivery and following write blocked despite B commit and priority zero insert', {
    a: await rows(a), b: await rows(b), pg: await routerState(),
    aHigh: await rows(a, 'priority_results'), bHigh: await rows(b, 'priority_results'),
    aCrud: await txHead(a), headAttempts: at(ids.managedHead).map((x) => x.outcome), laterAttempts: at(ids.managedLater).length,
  });

  const checkpoint = checkpoints === 'requests' ? await a.requestCheckpoint() : undefined;
  if (checkpoint) {
    await sleep(350);
    assert.equal(checkpoint.hasSynced, false);
    log('managed mode, explicit checkpoint remains unapplied behind CRUD', { hasSynced: checkpoint.hasSynced });
  }

  faults.set(ids.managedHead, 'lose ACK');
  await until('managed queue replay and both replicas catch up', async () =>
    await visible(a, ids.managedRemote) && await visible(b, ids.managedLater) && (await txHead(a)).length === 0
  );
  if (checkpoint) await checkpoint.waitForSync({ signal: AbortSignal.timeout(5_000) });
  assert.deepEqual(at(ids.managedHead).slice(-2).map((attempt) => attempt.outcome), ['commit then lose ACK', 'same receipt and ACK']);
  assert.equal(await visible(a, ids.highDelete, 'priority_results'), false);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM receipts WHERE operation_id=$1', [ids.managedHead])).rows[0].n, 1);
  log('managed mode, release and ACK replay', {
    a: await rows(a), b: await rows(b), pg: await routerState(),
    aHigh: await rows(a, 'priority_results'), aCrud: await txHead(a),
    outcomes: at(ids.managedHead).map(({ outcome, operationId }) => ({ outcome, operationId })),
    later: at(ids.managedLater).map(({ outcome }) => outcome),
    explicitCheckpointApplied: checkpoint?.hasSynced,
  });
  await a.close();
  a = undefined;
}

async function commitLocal(db, commandId, resultId, label) {
  await db.writeTransaction(async (txn) => {
    await txn.execute('INSERT INTO local_results(id, label) VALUES (?, ?)', [resultId, label]);
    await txn.execute('INSERT INTO outbox(id, result_id, label, attempts) VALUES (?, ?, ?, 0)', [commandId, resultId, label]);
  });
}

async function deliverLocal(db, commandId) {
  const command = await db.get('SELECT * FROM outbox WHERE id = ?', [commandId]);
  await db.execute('UPDATE outbox SET attempts = attempts + 1 WHERE id = ?', [commandId]);
  try {
    const response = await send(payload(command.result_id, command.label, command.id));
    if (!response.ok) return 'HTTP ' + response.status;
    assert.equal((await response.json()).operationId, command.id);
    await db.execute('DELETE FROM outbox WHERE id = ?', [command.id]);
    return 'ACK';
  } catch (error) {
    if (error instanceof TypeError) return 'lost ACK';
    throw error;
  }
}

async function separateQueue() {
  const projectionConnector = {
    ...syncOptions,
    powerSyncEndpoint: 'http://127.0.0.1:' + svcPort,
    authenticator: { async resolveCredentials() { return tokenFor(account); } },
  };
  a = open('projection-a.sqlite');
  await a.init();
  faults.set(ids.localHead, '503');
  await commitLocal(a, ids.localFirstCommand, ids.localHead, 'A localOnly head');
  await commitLocal(a, ids.localSecondCommand, ids.localLater, 'A localOnly independent result');
  assert.deepEqual(await txHead(a), []);
  await a.close();
  a = open('projection-a.sqlite');
  await a.init();
  assert.equal(await visible(a, ids.localHead, 'local_results'), true);
  assert.equal(await visible(a, ids.localLater, 'local_results'), true);
  assert.equal((await a.getAll('SELECT * FROM outbox')).length, 2);
  assert.deepEqual(await txHead(a), []);
  log('projection mode, offline SQLite reopen', { aLocal: await rows(a, 'local_results'), outbox: await a.getAll('SELECT * FROM outbox ORDER BY label'), aCrud: await txHead(a) });
  await a.connect(projectionConnector);
  await until('projection receives prior managed results', () => visible(a, ids.managedLater));

  assert.equal(await deliverLocal(a, ids.localFirstCommand), 'HTTP 503');
  assert.equal(await deliverLocal(a, ids.localSecondCommand), 'ACK');
  await put(b, ids.localRemote, 'B new unrelated result');
  await until('projection and B see new server rows while local head returns 503', async () =>
    await visible(a, ids.localRemote) && await visible(a, ids.localLater) && await visible(b, ids.localLater)
  );
  assert.equal(await deliverLocal(a, ids.localFirstCommand), 'HTTP 503');
  const checkpoint = checkpoints === 'requests' ? await a.requestCheckpoint() : undefined;
  if (checkpoint) await checkpoint.waitForSync({ signal: AbortSignal.timeout(5_000) });
  assert.equal(await visible(a, ids.localHead), false);
  assert.equal(await visible(a, ids.localHead, 'local_results'), true);
  assert.deepEqual(await txHead(a), []);
  log('projection mode, reads and independent write pass failing local command', {
    a: await rows(a), aLocal: await rows(a, 'local_results'), b: await rows(b),
    outbox: await a.getAll('SELECT * FROM outbox ORDER BY label'), aCrud: await txHead(a), explicitCheckpointApplied: checkpoint?.hasSynced,
  });

  faults.set(ids.localHead, 'lose ACK');
  assert.equal(await deliverLocal(a, ids.localFirstCommand), 'lost ACK');
  await until('committed result visible before app command acknowledgment', async () => await visible(a, ids.localHead) && await visible(b, ids.localHead));
  assert.equal(await visible(a, ids.localFirstCommand, 'outbox'), true);
  assert.equal((await displayedResults(a)).filter((row) => row.id === ids.localHead).length, 1);
  log('projection mode, row received while ACK absent', {
    projection: (await a.get('SELECT id,last_operation_id FROM results WHERE id = ?', [ids.localHead])),
    outbox: await a.getAll('SELECT * FROM outbox ORDER BY label'),
    displayCopies: (await displayedResults(a)).filter((row) => row.id === ids.localHead).length,
  });
  await a.close();
  a = open('projection-a.sqlite');
  await a.init();
  assert.equal(await deliverLocal(a, ids.localFirstCommand), 'ACK');
  assert.equal((await a.getAll('SELECT * FROM outbox')).length, 0);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM receipts WHERE operation_id=$1', [ids.localFirstCommand])).rows[0].n, 1);
  assert.deepEqual(at(ids.localHead).map((attempt) => attempt.outcome), ['503 before commit','503 before commit','commit then lose ACK','same receipt and ACK']);
  log('projection mode, ACK replay after SQLite reopen', {
    pg: await routerState(), outbox: await a.getAll('SELECT * FROM outbox ORDER BY label'),
    outcomes: at(ids.localHead).map(({ outcome, operationId }) => ({ outcome, operationId })),
  });

  await a.disconnect();
  const disconnected = { operationId: randomUUID(), resultId: randomUUID(), label: 'A uploads with its stream closed' };
  await commitLocal(a, disconnected.operationId, disconnected.resultId, disconnected.label);
  const [delivered, duplicate] = await Promise.all([
    deliverLocal(a, disconnected.operationId),
    send(payload(disconnected.resultId, disconnected.label, disconnected.operationId)),
  ]);
  assert.equal(delivered, 'ACK');
  assert.equal(duplicate.ok, true);
  assert.equal((await duplicate.json()).operationId, disconnected.operationId);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM receipts WHERE operation_id=$1', [disconnected.operationId])).rows[0].n, 1);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM results WHERE id=$1', [disconnected.resultId])).rows[0].n, 1);
  await until('B receives the result while A stream is disconnected', () => visible(b, disconnected.resultId));
  assert.equal(await visible(a, disconnected.resultId), false);
  assert.equal((await displayedResults(a)).filter((row) => row.id === disconnected.resultId).length, 1);
  await a.connect(projectionConnector);
  await until('A receives its result after reconnect', () => visible(a, disconnected.resultId));
  log('projection mode, disconnected upload and concurrent duplicate', {
    aReconnected: true, outcomes: at(disconnected.resultId).map(({ outcome }) => outcome),
  });
}

let passed = false;
try {
  await startTestServices();
  await managedQueue();
  await separateQueue();
  passed = true;
  log('PASS');
} finally {
  if (a) await a.close().catch(() => {});
  if (b) await b.close().catch(() => {});
  if (app) await new Promise((done) => app.close(done));
  if (service?.pid && service.exitCode === null && service.signalCode === null) {
    const stopped = once(service, 'exit');
    service.kill('SIGTERM');
    const timer = setTimeout(() => service.kill('SIGKILL'), 5000);
    await stopped;
    clearTimeout(timer);
  }
  if (pool) await pool.end();
  if (postgres) await postgres.stop().catch(() => {});
  pgLog.end();
  svcLog.end();
  await Promise.all([finished(pgLog), finished(svcLog)]);
  if (passed && !keepRun) await rm(run, { recursive: true, force: true });
  if (!passed || keepRun) log('scratch artifacts retained', { path: run });
}
