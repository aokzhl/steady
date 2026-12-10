import type { PowerSyncCredentials } from '@powersync/common'

import type { SyncToken } from '../api/task-sync-ports.ts'

function subject(token: string) {
  try {
    const payload = (token.split('.')[1] ?? '').replace(/-/g, '+').replace(/_/g, '/')
    const { sub } = JSON.parse(atob(payload)) as { sub?: unknown }
    return typeof sub === 'string' ? sub : null
  } catch {
    return null
  }
}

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
    if (!issued || subject(issued.token) !== owner) return null
    return {
      endpoint: base,
      token: issued.token,
      expiresAt: new Date(Date.now() + issued.expires_in * 1000),
    }
  }
}
