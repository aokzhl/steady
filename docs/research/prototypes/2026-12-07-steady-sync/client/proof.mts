import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { MutationObserver, QueryClient, onlineManager } from '@tanstack/query-core'
import { openProfile } from './main-projection.mjs'
import { createHistoryStore, type Result, type Snapshot } from './view-store.mjs'

async function eventually(check: () => boolean) {
  for (let i = 0; i < 400; i++) {
    if (check()) return
    await wait(5)
  }
  throw new Error('condition did not become true')
}
const dir = await mkdtemp(join(tmpdir(), 'steady-view-data-'))
const identity = (profileEpoch = randomUUID(), mainEpoch = randomUUID()) => ({
  profileEpoch, mainEpoch, requestId: randomUUID(),
})
const a = await openProfile(dir, 'a.db')
const b = await openProfile(dir, 'b.db')
const aHistory = a.openHistory('pomodoro', 2)
const bHistory = b.openHistory('pomodoro', 2)
const a1 = identity()
const a2 = identity(a1.profileEpoch, a1.mainEpoch)
const b1 = identity(undefined, a1.mainEpoch)
const storeA1 = createHistoryStore(a1)
const storeA2 = createHistoryStore(a2)
const storeB = createHistoryStore(b1)
let staleA: Snapshot | undefined
const offA1 = aHistory.subscribe(a1, (snapshot) => {
  staleA = structuredClone(snapshot)
  storeA1.accept(staleA)
})
const offA2 = aHistory.subscribe(a2, (snapshot) => storeA2.accept(structuredClone(snapshot)))
const offB = bHistory.subscribe(b1, (snapshot) => storeB.accept(structuredClone(snapshot)))
const ids = (store: ReturnType<typeof createHistoryStore>) => store.getSnapshot()?.rows.map((r) => r.id)
const result = (id: string, endedAt: number, kind = 'pomodoro'): Result => ({
  id, kind, endedAt, workMs: 1_500_000,
})
onlineManager.setOnline(false)
const queryClient = new QueryClient()
const finish = new MutationObserver(queryClient, {
  mutationFn: a.finishResult, networkMode: 'always', retry: false,
})
let aReopened: Awaited<ReturnType<typeof openProfile>> | undefined
let aRestartedHistory: ReturnType<typeof aHistoryFactory> | undefined
function aHistoryFactory(profile: typeof a) { return profile.openHistory('pomodoro', 2) }
try {
  await Promise.all([aHistory.ready, bHistory.ready])
  assert.deepEqual(ids(storeA1), [])
  assert.deepEqual(ids(storeB), [])

  await a.db.execute('INSERT INTO active_sessions (id, paused) VALUES (?, ?)', ['p1', 0])
  await finish.mutate(result('p1', 1))
  assert.equal(await a.db.getOptional('SELECT id FROM active_sessions WHERE id = ?', ['p1']), null)
  await a.finishResult(result('p2', 2))
  await a.finishResult(result('p3', 3))
  await a.finishResult(result('s1', 1, 'stopwatch'))
  await b.finishResult(result('b1', 10))
  await eventually(() => ids(storeA2)?.join() === 'p3,p2' && ids(storeB)?.join() === 'b1')
  assert.deepEqual(ids(storeA1), ['p3', 'p2'])
  assert.deepEqual(a.results.toArray.map(({ id }) => id).sort(), ['p1', 'p2', 'p3'])
  assert.ok(staleA)
  console.log('bounded snapshot contains 2 rows; on-demand source keeps all 3 predicate matches, excludes stopwatch')

  const a2Snapshot = storeA2.getSnapshot()!
  storeA2.accept({ ...a2Snapshot, revision: a2Snapshot.revision - 1, rows: [] })
  assert.equal(storeA2.getSnapshot(), a2Snapshot)
  storeB.accept(staleA)
  storeB.accept({ ...staleA, identity: { ...b1, requestId: 'previous-view' } })
  assert.deepEqual(ids(storeB), ['b1'])
  offA1()
  storeA1.dispose()

  await a.db.execute('DELETE FROM focus_results WHERE id = ?', ['p3'])
  await eventually(() => ids(storeA2)?.join() === 'p2,p1')
  storeA1.accept(staleA)
  assert.equal(storeA1.getSnapshot(), undefined)
  console.log('two windows share live projection; closing one leaves other live; stale revision, view and account ignored')

  offA2()
  offB()
  await aHistory.close()
  await a.close()
  aReopened = await openProfile(dir, 'a.db')
  aRestartedHistory = aHistoryFactory(aReopened)
  const restartedStore = createHistoryStore(identity())
  aRestartedHistory.subscribe(identity(), restartedStore.accept)
  const fresh = identity()
  const freshStore = createHistoryStore(fresh)
  aRestartedHistory.subscribe(fresh, freshStore.accept)
  await aRestartedHistory.ready
  assert.deepEqual(ids(freshStore), ['p2', 'p1'])
  assert.equal(restartedStore.getSnapshot(), undefined)
  freshStore.accept(a2Snapshot)
  assert.deepEqual(ids(freshStore), ['p2', 'p1'])
  const queue = await aReopened.db.getCrudBatch()
  assert.ok(queue?.crud.some((op) => op.id === 'p1'))
  console.log('offline restart rebuilt projection from SQLite and preserved CRUD queue; old main messages rejected')
} finally {
  if (aRestartedHistory) await aRestartedHistory.close()
  if (aReopened) await aReopened.close()
  if (!aReopened) { await aHistory.close(); await a.close() }
  await bHistory.close()
  await b.close()
  queryClient.clear()
  onlineManager.setOnline(true)
  await rm(dir, { recursive: true, force: true })
}
