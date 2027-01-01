import { join } from 'node:path'

import { app } from 'electron'
import { z } from 'zod'

import { createEncryptedFile } from './encrypted-file'
import { identity, tokenPair } from './session-schemas'

const record = z.object({
  tokens: tokenPair.nullable(),
  pendingRevocations: z.array(z.string().min(1)),
  owner: identity.nullable().default(null),
})
export type StoredSession = z.infer<typeof record>

export function createSessionStorage() {
  const file = createEncryptedFile(join(app.getPath('userData'), 'account-session.enc'))

  async function load(): Promise<StoredSession> {
    const raw = await file.read()
    if (raw === null) return { tokens: null, pendingRevocations: [], owner: null }
    const state = record.safeParse(raw)
    if (state.success) return state.data
    // Early releases encrypted the pair directly.
    return { tokens: tokenPair.parse(raw), pendingRevocations: [], owner: null }
  }

  return { load, persist: (next: StoredSession) => file.write(next) }
}
