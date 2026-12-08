// Throwaway prototype. The PowerSync database is real. Server and downloaded rows are fixtures.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PowerSyncDatabase, Schema, Table, column } from '@powersync/node'

const schema = new Schema({
  // The live system populates this table through replication. The fixture writes it locally.
  replica_fixture: new Table({ row_json: column.text }, { localOnly: true }),
  task_commands: new Table({
    task_id: column.text,
    local_seq: column.integer,
    patch_json: column.text,
    expected_json: column.text,
    depends_json: column.text,
    delivery: column.text,
    committed_version: column.integer,
  }, { localOnly: true }),
})
const directory = await mkdtemp(join(tmpdir(), 'steady-ledger-prototype-'))
const open = () => new PowerSyncDatabase({
  schema,
  database: { dbLocation: directory, dbFilename: 'prototype.sqlite' },
})
let db = open()

function initialTask(id) {
  return { id, version: 1, title: 'Initial', status: 'todo', revisions: { title: 1, status: 1 } }
}

const server = new Map(['a', 'b', 'c'].map((id) => [id, initialTask(id)]))
const receipts = new Map()

function commit(command) {
  const key = command.id
  const body = JSON.stringify(command)
  const previous = receipts.get(key)
  if (previous) {
    assert.equal(body, previous.body)
    return previous.receipt
  }

  const current = server.get(command.taskId)
  const conflicts = Object.keys(command.patch)
    .filter((field) => current.revisions[field] !== command.expected[field])
  let receipt
  if (conflicts.length) {
    receipt = { kind: 'conflict', current: structuredClone(current), conflicts }
  } else {
    const version = current.version + 1
    const revisions = { ...current.revisions }
    for (const field of Object.keys(command.patch)) revisions[field] = version
    const updated = { ...current, ...command.patch, version, revisions }
    server.set(command.taskId, updated)
    receipt = { kind: 'accepted', version, revisions }
  }
  receipts.set(key, { body, receipt })
  return receipt
}

async function installReplica(id) {
  await db.execute(
    'INSERT OR REPLACE INTO replica_fixture (id, row_json) VALUES (?, ?)',
    [id, JSON.stringify(server.get(id))],
  )
}

const readReplica = async (tx, id) =>
  JSON.parse((await tx.get('SELECT row_json FROM replica_fixture WHERE id = ?', [id])).row_json)

function readCommands(tx, id) {
  return tx.getAll(
    'SELECT * FROM task_commands WHERE task_id = ? ORDER BY local_seq', [id],
  )
}

async function record(taskId, patch, abortForProbe = false) {
  const id = randomUUID()
  await db.writeTransaction(async (tx) => {
    const base = await readReplica(tx, taskId)
    const commands = await readCommands(tx, taskId)
    const expected = {}
    const depends = {}

    for (const field of Object.keys(patch)) {
      const last = commands.findLast((command) =>
        command.delivery === 'queued' && Object.hasOwn(JSON.parse(command.patch_json), field))
      if (last) depends[field] = last.id
      else expected[field] = base.revisions[field]
    }

    const sequence = (await tx.get('SELECT COALESCE(MAX(local_seq), 0) AS n FROM task_commands')).n + 1
    await tx.execute(
      `INSERT INTO task_commands (id, task_id, local_seq, patch_json, expected_json,
        depends_json, delivery) VALUES (?, ?, ?, ?, ?, ?, 'queued')`,
      [id, taskId, sequence, JSON.stringify(patch), JSON.stringify(expected), JSON.stringify(depends)],
    )
    if (abortForProbe) throw new Error('abort transaction')
  })
  return id
}

async function visible(id) {
  return db.readTransaction(async (tx) => {
    const base = await readReplica(tx, id)
    for (const command of await readCommands(tx, id)) {
      if (command.delivery === 'queued' ||
          (command.delivery === 'accepted' && base.version < command.committed_version)) {
        Object.assign(base, JSON.parse(command.patch_json))
      }
    }
    return base
  })
}

async function nextCommand() {
  // Probe runs a single uploader. Production also seals the request and persists retry state.
  const rows = await db.getAll('SELECT * FROM task_commands ORDER BY local_seq')
  const row = rows.find((candidate) =>
    candidate.delivery === 'queued' &&
    Object.keys(JSON.parse(candidate.depends_json)).length === 0 &&
    !rows.some((earlier) => earlier.task_id === candidate.task_id &&
      earlier.local_seq < candidate.local_seq && ['queued', 'conflict'].includes(earlier.delivery)))
  return row && {
    id: row.id, taskId: row.task_id,
    patch: JSON.parse(row.patch_json), expected: JSON.parse(row.expected_json),
  }
}

async function applyReceipt(command, receipt) {
  await db.writeTransaction(async (tx) => {
    await tx.execute('UPDATE task_commands SET delivery = ?, committed_version = ? WHERE id = ?', [
      receipt.kind, receipt.version ?? null, command.id,
    ])
    if (receipt.kind === 'conflict') return
    for (const successor of await readCommands(tx, command.taskId)) {
      const depends = JSON.parse(successor.depends_json)
      const dependentFields = Object.keys(depends).filter((field) => depends[field] === command.id)
      if (dependentFields.length === 0) continue
      const expected = JSON.parse(successor.expected_json)
      for (const field of dependentFields) {
        expected[field] = receipt.revisions[field]
        delete depends[field]
      }
      await tx.execute('UPDATE task_commands SET expected_json = ?, depends_json = ? WHERE id = ?', [
        JSON.stringify(expected), JSON.stringify(depends), successor.id,
      ])
    }
  })
}

try {
  await db.init()
  for (const id of server.keys()) await installReplica(id)

  await assert.rejects(record('a', { title: 'Rolled back' }, true), /abort transaction/)
  assert.equal((await visible('a')).title, 'Initial')
  assert.equal(await nextCommand(), undefined)

  const firstId = await record('a', { title: 'Mac 1' })
  const secondId = await record('a', { title: 'Mac 2' })
  const otherId = await record('b', { status: 'done' })
  const wire = await nextCommand()
  assert.equal(wire.id, firstId)
  assert.equal((await visible('a')).title, 'Mac 2')
  const firstReceipt = commit(wire) // Simulate losing the HTTP response after commit.

  await db.close()
  db = open()
  await db.init()
  assert.deepEqual(await nextCommand(), wire)
  assert.equal((await visible('a')).title, 'Mac 2')
  assert.equal((await db.getUploadQueueStats(false)).count, 0)

  commit({ id: 'phone-edit-a', taskId: 'a', patch: { title: 'Phone' }, expected: { title: 2 } })
  await installReplica('a') // Receives v3 before the Mac finds out its own v2 was accepted.
  assert.equal((await visible('a')).title, 'Mac 2')
  assert.deepEqual(commit(await nextCommand()), firstReceipt)
  await applyReceipt(wire, firstReceipt)

  const next = await nextCommand()
  assert.equal(next.id, secondId)
  assert.equal(next.expected.title, 2) // Keep the first operation's revision, even though v3 is visible.
  const rejected = commit(next)
  assert.equal(rejected.kind, 'conflict')
  await applyReceipt(next, rejected)
  assert.equal((await visible('a')).title, 'Phone')
  assert.equal((await db.get('SELECT patch_json FROM task_commands WHERE id = ?', [secondId])).patch_json, '{"title":"Mac 2"}')

  const other = await nextCommand()
  assert.equal(other.id, otherId)
  await applyReceipt(other, commit(other)) // ACK before SQLite applies the server row.
  assert.equal((await visible('b')).status, 'done')
  await installReplica('b')
  assert.equal((await visible('b')).status, 'done')

  const independentId = await record('c', { status: 'done' })
  commit({ id: 'phone-edit-c', taskId: 'c', patch: { title: 'Phone' }, expected: { title: 1 } })
  const independent = await nextCommand()
  assert.equal(independent.id, independentId)
  await applyReceipt(independent, commit(independent))
  await installReplica('c')
  assert.equal((await visible('c')).title, 'Phone')
  assert.equal((await visible('c')).status, 'done')
  assert.equal((await db.getUploadQueueStats(false)).count, 0)

  console.log('Verified: rollback, restart, stable replay, replica before ACK, ACK before replica, dependent revision, isolated conflict, independent fields, empty SDK queue.')
} finally {
  await db.close()
  await rm(directory, { recursive: true, force: true })
}
