import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { column, PowerSyncDatabase, Schema, Table } from '@powersync/node'
import { createCollection, createLiveQueryCollection, eq } from '@tanstack/db'
import { powerSyncCollectionOptions } from '@tanstack/powersync-db-collection'
import { sqliteProjection } from './sqlite-projection.mjs'

const schema = new Schema({
  confirmed: new Table({ title: column.text, version: column.integer }),
  pending: new Table({ title: column.text }, { localOnly: true }),
})
schema.withRawTables({ pending_raw: { schema: { localOnly: true } } })
const dir = await mkdtemp(join(tmpdir(), 'steady-overlay-proof-'))
const db = new PowerSyncDatabase({ schema, database: { dbLocation: dir, dbFilename: 'account.db' } })
await db.init()

if (false) {
  // @ts-expect-error A PowerSync RawTable is not the Table accepted by this adapter.
  powerSyncCollectionOptions({ database: db, table: schema.rawTables[0]! })
}

await db.execute('CREATE TABLE pending_raw (id TEXT PRIMARY KEY, title TEXT NOT NULL) STRICT')
await db.writeTransaction(async (tx) => {
  await tx.execute('INSERT INTO confirmed (id, title, version) VALUES (?, ?, ?)', ['task', 'before', 1])
  await tx.execute('INSERT INTO pending (id, title) VALUES (?, ?)', ['task', 'optimistic'])
  await tx.execute('INSERT INTO pending_raw (id, title) VALUES (?, ?)', ['task', 'optimistic'])
})

const batch = await db.getCrudBatch()
assert.deepEqual(batch?.crud.map(({ table }) => table), ['confirmed'])
await batch?.complete()

const confirmed = createCollection(powerSyncCollectionOptions({ database: db, table: schema.props.confirmed }))
const pending = createCollection(powerSyncCollectionOptions({ database: db, table: schema.props.pending }))
const joined = createLiveQueryCollection((q) => q
  .from({ confirmed })
  .leftJoin({ pending }, ({ confirmed, pending }) => eq(confirmed.id, pending.id))
  .select(({ confirmed, pending }) => ({
    id: confirmed.id, version: confirmed.version, pendingTitle: pending?.title,
  })))

type OverlayRow = { id: string; version: number; pendingTitle: string | null }
const overlaySQL = (source: 'pending' | 'pending_raw') => `
  SELECT c.id, c.version, p.title AS pendingTitle
  FROM confirmed AS c LEFT JOIN ${source} AS p ON p.id = c.id
  WHERE c.id = ?`
const watchedManaged = db.query<OverlayRow>({ sql: overlaySQL('pending'), parameters: ['task'] }).watch()
const watchedRaw = db.query<OverlayRow>({ sql: overlaySQL('pending_raw'), parameters: ['task'] }).watch()
const atomicProjection = sqliteProjection<OverlayRow>(db, {
  sql: overlaySQL('pending_raw'), parameters: ['task'],
})
const emptyProjection = sqliteProjection<OverlayRow>(db, {
  sql: overlaySQL('pending_raw'), parameters: ['unknown-task'],
})
const projectionEmissions: string[] = []
const projectionSubscription = atomicProjection.subscribeChanges(() => {
  for (const row of atomicProjection.toArray) {
    projectionEmissions.push(`${row.version}:${row.pendingTitle ?? '-'}`)
  }
})
const liveEmissions: string[] = []
const joinedSubscription = joined.subscribeChanges(() => {
  const row = joined.toArray[0]
  if (row) liveEmissions.push(`${row.version}:${row.pendingTitle ?? '-'}`)
})
const watchManagedEmissions: string[] = []
const watchRawEmissions: string[] = []
const disposeManaged = watchedManaged.registerListener({ onData(rows) {
  for (const row of rows) watchManagedEmissions.push(`${row.version}:${row.pendingTitle ?? '-'}`)
} })
const disposeRaw = watchedRaw.registerListener({ onData(rows) {
  for (const row of rows) watchRawEmissions.push(`${row.version}:${row.pendingTitle ?? '-'}`)
} })
async function eventually(check: () => boolean) {
  for (let i = 0; i < 400; i++) {
    if (check()) return
    await wait(5)
  }
  throw new Error('condition did not become true')
}

try {
  await Promise.all([joined.preload(), atomicProjection.preload(), emptyProjection.preload()])
  assert.deepEqual(emptyProjection.toArray, [])
  assert.equal(pending.toArray[0]?.title, 'optimistic')
  await eventually(() => watchedManaged.state.data[0]?.pendingTitle === 'optimistic'
    && watchedRaw.state.data[0]?.pendingTitle === 'optimistic')
  projectionEmissions.length = 0
  liveEmissions.length = 0
  watchManagedEmissions.length = 0
  watchRawEmissions.length = 0

  await db.writeTransaction(async (tx) => {
    await tx.execute('UPDATE confirmed SET title = ?, version = ? WHERE id = ?', ['accepted', 2, 'task'])
    await tx.execute('DELETE FROM pending WHERE id = ?', ['task'])
    await tx.execute('DELETE FROM pending_raw WHERE id = ?', ['task'])
  })
  await eventually(() => liveEmissions.at(-1) === '2:-'
    && watchManagedEmissions.at(-1) === '2:-' && watchRawEmissions.at(-1) === '2:-')
  await eventually(() => projectionEmissions.at(-1) === '2:-')
  assert.deepEqual([...new Set(projectionEmissions)], ['2:-'])
  assert.ok(liveEmissions.includes('1:-') || liveEmissions.includes('2:optimistic'))
  assert.deepEqual([...new Set(watchManagedEmissions)], ['2:-'])
  assert.deepEqual([...new Set(watchRawEmissions)], ['2:-'])

  // Confirm that the raw side by itself is observable, not only selected when the managed table changes.
  await db.execute('INSERT INTO pending_raw (id, title) VALUES (?, ?)', ['task', 'raw local edit'])
  await eventually(() => watchRawEmissions.at(-1) === '2:raw local edit')
  assert.equal(watchManagedEmissions.at(-1), '2:-')
  console.log('Local-only managed table works with native TanStack DB adapter and creates no CRUD upload entry.')
  console.log('Two native collections joined in TanStack DB published:', liveEmissions)
  console.log('Single watched SQL managed overlay published:', watchManagedEmissions)
  console.log('Single watched SQL raw overlay published:', watchRawEmissions)
} finally {
  projectionSubscription.unsubscribe()
  await atomicProjection.cleanup()
  await emptyProjection.cleanup()
  disposeRaw()
  disposeManaged()
  await watchedRaw.close()
  await watchedManaged.close()
  joinedSubscription.unsubscribe()
  await joined.cleanup()
  await confirmed.cleanup()
  await pending.cleanup()
  await db.close()
  await rm(dir, { recursive: true, force: true })
}
