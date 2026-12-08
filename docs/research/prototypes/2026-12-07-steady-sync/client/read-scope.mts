import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { column, PowerSyncDatabase, Schema, Table } from '@powersync/node'
import { createCollection, createLiveQueryCollection, eq } from '@tanstack/db'
import { powerSyncCollectionOptions } from '@tanstack/powersync-db-collection'

const directory = await mkdtemp(join(tmpdir(), 'steady-read-scope-'))
const schema = new Schema({
  tasks: new Table({
    project_id: column.text,
    title: column.text,
    planned_at: column.integer,
    note: column.text,
  }, { localOnly: true, indexes: { project_planned: ['project_id', 'planned_at'] } }),
})
const db = new PowerSyncDatabase({
  schema,
  database: { dbLocation: directory, dbFilename: 'scope.sqlite' },
})

try {
  await db.init()
  await db.writeTransaction(async (tx) => {
    for (let id = 1; id <= 10_000; id++) {
      await tx.execute('INSERT INTO tasks (id, project_id, title, planned_at, note) VALUES (?, ?, ?, ?, ?)', [
        String(id), 'project-' + (id % 5), 'Task ' + id, id, 'Local text for the note. '.repeat(5),
      ])
    }
  })

  const project = 'project-2'
  const limit = 50
  const sqlRows = await db.getAll<{ id: string; title: string | null; planned_at: number | null }>(
    'SELECT id, title, planned_at FROM tasks WHERE project_id = ? ORDER BY planned_at DESC LIMIT ?',
    [project, limit],
  )
  const tasks = createCollection(powerSyncCollectionOptions({
    database: db,
    table: schema.props.tasks,
    syncMode: 'on-demand',
  }))
  const live = createLiveQueryCollection((q) => q
    .from({ task: tasks })
    .where(({ task }) => eq(task.project_id, project))
    .orderBy(({ task }) => task.planned_at, 'desc')
    .limit(limit)
    .select(({ task }) => ({ id: task.id, title: task.title, planned_at: task.planned_at })))
  try {
    await live.preload()
    const dto = live.toArray.map(({ id, title, planned_at }) => ({ id, title, planned_at }))
    assert.deepEqual(dto, sqlRows)
    assert.equal(dto.length, limit)
    const sourceBytes = Buffer.byteLength(JSON.stringify(tasks.toArray))
    const projectionBytes = Buffer.byteLength(JSON.stringify(sqlRows))
    console.log(JSON.stringify({
      fixtureRows: 10_000,
      matchingRows: 2_000,
      nativeSourceRows: tasks.size,
      projectedRows: live.size,
      boundedSqlRows: sqlRows.length,
      nativeSourceJsonBytes: sourceBytes,
      projectionJsonBytes: projectionBytes,
    }))
  } finally {
    await live.cleanup()
    await tasks.cleanup()
  }
} finally {
  await db.close()
  await rm(directory, { recursive: true, force: true })
}
