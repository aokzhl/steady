import type { SyncStatus } from '@powersync/common'

/**
 * Whether the tasks of an account have reached this device: `loading` until its first full
 * synchronization ends, `offline` while it cannot connect, `loaded` from then on for good. Until
 * then an empty list does not mean that the account has no tasks. A guest is always `loaded`.
 */
export type FirstLoad = 'loading' | 'offline' | 'loaded'

/**
 * The first load by the status of PowerSync, which keeps a finished one in the file. An error of
 * the connection stays in the status until the next checkpoint, so the attempts to connect again
 * read as offline and an open connection does not.
 */
export function firstLoadOf(status: SyncStatus): FirstLoad {
  if (status.hasSynced) return 'loaded'
  return !status.connected && status.downloadError ? 'offline' : 'loading'
}

/** Instead of an empty list before the first load ends; null once the list is really empty. */
export function firstLoadTitle(load: FirstLoad): string | null {
  if (load === 'loaded') return null
  return load === 'offline'
    ? 'Нет связи. Задачи загрузятся, когда появится сеть.'
    : 'Загружаем задачи…'
}
