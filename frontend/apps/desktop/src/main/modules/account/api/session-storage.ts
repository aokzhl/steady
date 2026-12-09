import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { app, safeStorage } from 'electron'
import { z } from 'zod'

import { identity, tokenPair } from './session-schemas'

const record = z.object({
  tokens: tokenPair.nullable(),
  pendingRevocations: z.array(z.string().min(1)),
  owner: identity.nullable().default(null),
})
export type StoredSession = z.infer<typeof record>

export function createSessionStorage() {
  const file = join(app.getPath('userData'), 'account-session.enc')

  async function load(): Promise<StoredSession> {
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

  async function persist(next: StoredSession) {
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
    } finally {
      await rm(temp, { force: true })
    }
  }

  return { load, persist }
}
