import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { createCollection } from '@tanstack/db'
import { QueryClient, onlineManager } from '@tanstack/query-core'
import { queryCollectionOptions } from '@tanstack/query-db-collection'

type Row = { id: string; workMs: number }
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((accept) => { resolve = accept })
  return { promise, resolve }
}

async function run(cancel: boolean) {
  const client = new QueryClient()
  const oldResponse = deferred<Row[]>()
  const started = deferred<void>()
  const queryKey = ['local', 'fresh-profile-epoch', 'history'] as const
  let requestCount = 0
  const collection = createCollection(queryCollectionOptions({
    queryClient: client, queryKey,
    queryFn: ({ signal }) => {
      ++requestCount
      if (requestCount !== 1) return Promise.resolve([{ id: 'second', workMs: 20 }])
      started.resolve()
      signal.addEventListener('abort', () => {})
      return oldResponse.promise // Simulated IPC handler continues even if renderer cancels.
    },
    getKey: (row) => row.id,
    networkMode: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  }))
  try {
    const ready = collection.preload()
    await started.promise
    if (cancel) await client.cancelQueries({ queryKey, exact: true })
    const refreshing = client.invalidateQueries({ queryKey, exact: true })
    oldResponse.resolve([{ id: 'first', workMs: 10 }])
    await Promise.all([ready, refreshing])
    await delay(10)
    assert.equal(requestCount, cancel ? 2 : 1)
    assert.deepEqual(collection.toArray.map(({ id }) => id), [cancel ? 'second' : 'first'])
    console.log(cancel
      ? 'cancel then invalidate starts a new read, ignores the late first result and installs fresh rows'
      : 'plain invalidation deduplicates the pending initial read; stale rows install with no replacement request')
  } finally {
    await collection.cleanup()
    client.clear()
  }
}

onlineManager.setOnline(false)
try {
  await run(false)
  await run(true)
} finally {
  onlineManager.setOnline(true)
}
