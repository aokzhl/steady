import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { Account, SessionState, Tokens } from '@steady/native-session'
import { app, safeStorage } from 'electron'
import { z } from 'zod'
import type { AccountContext } from '../ipc'

export const tokenPair = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
})
export const identity = z.object({ id: z.uuid(), email: z.string().min(1) })
const record = z.object({
  tokens: tokenPair.nullable(),
  pendingRevocations: z.array(z.string().min(1)),
  owner: identity.nullable().default(null),
})
type Record = z.infer<typeof record>
class StaleContext extends Error {}

export function createAccountVault() {
  const file = join(app.getPath('userData'), 'account-session.enc')
  let saved: Record | undefined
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

  async function load(): Promise<Record> {
    let encrypted: Buffer
    try {
      encrypted = await readFile(file)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return { tokens: null, pendingRevocations: [], owner: null }
      throw error
    }
    const { result } = await safeStorage.decryptStringAsync(encrypted)
    const raw: unknown = JSON.parse(result)
    const state = record.safeParse(raw)
    if (state.success) return state.data
    // Early releases encrypted the pair directly.
    return { tokens: tokenPair.parse(raw), pendingRevocations: [], owner: null }
  }

  async function persist(next: Record) {
    if (!(await safeStorage.isAsyncEncryptionAvailable()))
      throw new Error('Хранилище ключей недоступно.')
    const temp = file + '.' + randomUUID()
    try {
      await writeFile(temp, await safeStorage.encryptStringAsync(JSON.stringify(next)), {
        mode: 0o600,
        flag: 'wx',
        flush: true,
      })
      await rename(temp, file)
      saved = next
    } finally {
      await rm(temp, { force: true })
    }
  }

  return {
    read: () => ordered(async () => (saved ??= await load())),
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
        const disk = await load()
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
