import { randomUUID } from 'node:crypto'
import type { Account, SessionState, Tokens } from '@steady/native-session'
import type { AccountContext } from '../../../../ipc'

import { createSessionStorage, type StoredSession } from '../api/session-storage'

class StaleContext extends Error {}

export function createAccountVault() {
  const storage = createSessionStorage()
  let saved: StoredSession | undefined
  let active: { scope: string; owner: string } | null = null
  let generation = 0
  let writing: Promise<unknown> = Promise.resolve()
  const issued = new Map<string, Tokens>()
  const owners = new WeakMap<Tokens, Account>()

  // Legacy-owner confirmation and rotation/tombstone writes share one atomic record.
  function ordered<T>(operation: () => Promise<T>) {
    const result = writing.then(operation)
    writing = result.catch((error: unknown) => {
      if (!(error instanceof StaleContext)) active = null
    })
    return result
  }

  async function persist(next: StoredSession) {
    await storage.persist(next)
    saved = next
  }

  return {
    read: () => ordered(async () => (saved ??= await storage.load())),
    write: (state: SessionState) =>
      ordered(async () => {
        const pair = state.tokens
        const newLogin = pair && issued.has(pair.refresh_token)
        const owner = pair
          ? (owners.get(pair) ?? (saved?.tokens === pair ? saved.owner : null))
          : null
        if (
          newLogin ||
          saved?.owner?.id !== owner?.id ||
          Boolean(saved?.tokens) !== Boolean(pair)
        ) {
          active = null
        }
        if (newLogin) generation++
        try {
          await persist({ ...state, owner })
        } finally {
          if (pair) issued.delete(pair.refresh_token)
          for (const token of state.pendingRevocations) issued.delete(token)
        }
      }),
    issued(tokens: Tokens) {
      issued.set(tokens.refresh_token, tokens)
      return tokens
    },
    rotated(previous: string, next: Tokens) {
      if (saved?.tokens?.refresh_token === previous && saved.owner) owners.set(next, saved.owner)
      return next
    },
    confirmed: (access: string, account: Account) =>
      ordered(async () => {
        for (const tokens of issued.values())
          if (tokens.access_token === access) owners.set(tokens, account)
        if (saved?.tokens?.access_token !== access) return
        if (saved.owner?.id === account.id && saved.owner.email === account.email) return
        if (saved.owner && saved.owner.id !== account.id) generation++
        active = null
        await persist({ ...saved, owner: account })
      }),
    get generation() {
      return generation
    },
    context: (account: Account | null, offline: boolean, start: number) =>
      ordered(async (): Promise<AccountContext> => {
        if (start !== generation) throw new StaleContext('Контекст аккаунта изменился.')
        // A cached native session can outlive a locked, removed or replaced vault.
        const disk = await storage.load()
        if (
          !saved ||
          disk.tokens?.access_token !== saved.tokens?.access_token ||
          disk.tokens?.refresh_token !== saved.tokens?.refresh_token ||
          disk.owner?.id !== saved.owner?.id ||
          disk.owner?.email !== saved.owner?.email
        )
          throw new Error('Хранилище аккаунта изменилось.')
        const owner = disk.tokens ? disk.owner?.id : 'guest'
        if (!owner || (offline ? !disk.tokens : disk.owner?.id !== account?.id)) {
          active = null
          return { kind: 'unavailable', account: null, scope: null }
        }
        active ??= { owner, scope: randomUUID() }
        if (!disk.tokens) return { kind: 'guest', scope: active.scope }
        if (!account) return { kind: 'unavailable', account: disk.owner, scope: active.scope }
        return { kind: 'signedIn', account, scope: active.scope }
      }),
    lock() {
      active = null
    },
    beginSignOut() {
      active = null
      generation++
    },
    taskOwner(scope: unknown) {
      if (!active || active.scope !== scope) throw new Error('Контекст задачи изменился.')
      return active.owner
    },
  }
}
