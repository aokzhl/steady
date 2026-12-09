import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { SessionState } from '@steady/native-session'
import { app, safeStorage } from 'electron'
import { z } from 'zod'

export const tokenPair = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
})

const record = z.object({
  tokens: tokenPair.nullable(),
  pendingRevocations: z.array(z.string().min(1)),
})

export function createAccountVault() {
  const file = join(app.getPath('userData'), 'account-session.enc')
  return {
    async read(): Promise<SessionState> {
      let encrypted: Buffer
      try {
        encrypted = await readFile(file)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
          return { tokens: null, pendingRevocations: [] }
        throw error
      }
      const { result } = await safeStorage.decryptStringAsync(encrypted)
      const saved: unknown = JSON.parse(result)
      const state = record.safeParse(saved)
      if (state.success) return state.data
      // Earlier Steady builds encrypted the token pair directly in the same file.
      return { tokens: tokenPair.parse(saved), pendingRevocations: [] }
    },
    async write(state: SessionState) {
      if (!(await safeStorage.isAsyncEncryptionAvailable()))
        throw new Error('Хранилище ключей недоступно.')
      const temp = file + '.' + randomUUID()
      try {
        await writeFile(temp, await safeStorage.encryptStringAsync(JSON.stringify(state)), {
          mode: 0o600,
          flag: 'wx',
          flush: true,
        })
        await rename(temp, file)
      } finally {
        await rm(temp, { force: true })
      }
    },
  }
}
