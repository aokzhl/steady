import type { PowerSyncCredentials } from '@powersync/common'

import type { SyncToken } from '../api/task-sync-ports.ts'
import { jwtSubject } from './jwt-subject.ts'

function syncEndpoint(value: string) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw new Error('Для синхронизации задач нужен HTTPS-адрес сервиса синхронизации.')
  return url.href.replace(/\/$/, '')
}

// After an account switch the session may already answer for another account.
export function syncCredentials({
  owner,
  endpoint,
  issueSyncToken,
}: {
  owner: string
  endpoint: string
  issueSyncToken: () => Promise<SyncToken | null>
}) {
  return async (): Promise<PowerSyncCredentials | null> => {
    const base = syncEndpoint(endpoint)
    const issued = await issueSyncToken()
    if (!issued || jwtSubject(issued.token) !== owner) return null
    return {
      endpoint: base,
      token: issued.token,
      expiresAt: new Date(Date.now() + issued.expires_in * 1000),
    }
  }
}
