import { column, PowerSyncDatabase, Schema, Table } from '@powersync/node'
import { createCollection, createLiveQueryCollection, eq } from '@tanstack/db'
import { powerSyncCollectionOptions } from '@tanstack/powersync-db-collection'
import type { Snapshot, Result, ViewIdentity } from './view-store.mjs'

const schema = new Schema({
  focus_results: new Table(
    { kind: column.text, ended_at: column.integer, work_ms: column.integer },
    { indexes: { kind_end: ['kind', 'ended_at'] } },
  ),
  active_sessions: new Table({ paused: column.integer }, { localOnly: true }),
})

export async function openProfile(dbLocation: string, dbFilename: string) {
  const db = new PowerSyncDatabase({ schema, database: { dbLocation, dbFilename } })
  await db.init()
  const results = createCollection(powerSyncCollectionOptions({
    database: db, table: schema.props.focus_results, syncMode: 'on-demand',
  }))

  function openHistory(kind: string, limit: number) {
    const history = createLiveQueryCollection((q) => q
      .from({ result: results })
      .where(({ result }) => eq(result.kind, kind))
      .orderBy(({ result }) => result.ended_at, 'desc')
      .orderBy(({ result }) => result.id, 'asc')
      .limit(limit))

    type Sink = { identity: ViewIdentity; send: (snapshot: Snapshot) => void }
    const sinks = new Set<Sink>()
    let lastRows: readonly Result[] | undefined
    let revision = 0
    function deliver(sink: Sink, rows: readonly Result[]) {
      sink.send({ identity: sink.identity, revision, rows })
    }
    function publish() {
      if (!history.isReady()) return
      const rows = history.toArray.map(({ id, kind, ended_at, work_ms }) => ({
        id, kind: kind!, endedAt: ended_at!, workMs: work_ms!,
      }))
      if (lastRows && lastRows.length === rows.length && rows.every((row, i) =>
        row.id === lastRows![i]!.id && row.kind === lastRows![i]!.kind
        && row.endedAt === lastRows![i]!.endedAt && row.workMs === lastRows![i]!.workMs,
      )) return
      lastRows = rows
      ++revision
      for (const sink of sinks) deliver(sink, rows)
    }
    const sub = history.subscribeChanges(publish)
    const removeReady = history.onFirstReady(publish)
    return {
      ready: history.preload(),
      subscribe(identity: ViewIdentity, send: Sink['send']) {
        const sink = { identity, send }
        sinks.add(sink)
        if (lastRows) deliver(sink, lastRows)
        return () => { sinks.delete(sink) }
      },
      async close() {
        sinks.clear()
        removeReady()
        sub.unsubscribe()
        await history.cleanup()
      },
    }
  }

  async function finishResult(row: Result) {
    // This test writes a managed row to exercise the native adapter and its queue.
    // The proposed Steady command path writes localOnly state, as in command-ledger.mjs.
    await db.writeTransaction(async (tx) => {
      await tx.execute('INSERT INTO focus_results (id, kind, ended_at, work_ms) VALUES (?, ?, ?, ?)',
        [row.id, row.kind, row.endedAt, row.workMs])
      await tx.execute('DELETE FROM active_sessions WHERE id = ?', [row.id])
    })
  }

  return {
    db, results, openHistory, finishResult,
    async close() {
      await results.cleanup()
      await db.close()
    },
  }
}
