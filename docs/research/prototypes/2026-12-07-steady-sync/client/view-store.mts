import { useSyncExternalStore } from 'react'
import { useMutation } from '@tanstack/react-query'

export type Result = { id: string; kind: string; endedAt: number; workMs: number }
export type ViewIdentity = { mainEpoch: string; profileEpoch: string; requestId: string }
export type Snapshot = { identity: ViewIdentity; revision: number; rows: readonly Result[] }

export function createHistoryStore(identity: ViewIdentity) {
  let snapshot: Snapshot | undefined
  let alive = true
  const listeners = new Set<() => void>()
  const notify = () => { for (const listener of listeners) listener() }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    accept(next: Snapshot) {
      if (!alive
        || identity.mainEpoch !== next.identity.mainEpoch
        || identity.profileEpoch !== next.identity.profileEpoch
        || identity.requestId !== next.identity.requestId
        || next.revision <= (snapshot?.revision ?? -1)) return
      snapshot = next
      notify()
    },
    dispose() {
      alive = false
      snapshot = undefined
      notify()
      listeners.clear()
    },
  }
}

export type HistoryStore = ReturnType<typeof createHistoryStore>

export function useHistory(store: HistoryStore) {
  return useSyncExternalStore(store.subscribe, store.getSnapshot)
}

export function useFinishResult(finish: (result: Result) => Promise<void>) {
  return useMutation({ mutationFn: finish, networkMode: 'always', retry: false })
}
