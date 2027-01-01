import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'

import { safeStorage } from 'electron'

/** A record that only this app can read, by its key in the Keychain. It is replaced as a whole. */
export function createEncryptedFile(file: string) {
  return {
    /** Null while there is none. */
    async read(): Promise<unknown> {
      let encrypted: Buffer
      try {
        encrypted = await readFile(file)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw error
      }
      const { result } = await safeStorage.decryptStringAsync(encrypted)
      return JSON.parse(result)
    },
    async write(next: unknown) {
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
    },
    remove: () => rm(file, { force: true }),
  }
}
