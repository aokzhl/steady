import { join } from 'node:path'

import type { StartedProvider } from '@steady/native-session/provider'
import { app } from 'electron'
import { z } from 'zod'

import { createEncryptedFile } from './encrypted-file'

const started = z.object({
  verifier: z.string().min(1),
  purpose: z.enum(['signIn', 'link']),
  until: z.number(),
})

/**
 * The secret of a sign-in the browser is open for. Encrypted as the session is, it outlives the app: a return
 * that starts Steady again still finishes the sign-in.
 */
export function createProviderSecret() {
  const file = createEncryptedFile(join(app.getPath('userData'), 'provider-sign-in.enc'))
  return {
    async read(): Promise<StartedProvider | null> {
      // One that cannot be read is as good as none: the person begins again.
      const raw = await file.read().catch(() => null)
      return started.safeParse(raw).data ?? null
    },
    write: (next: StartedProvider | null) => (next ? file.write(next) : file.remove()),
  }
}
