import type { StartedProvider } from '@steady/native-session/provider'
import * as SecureStore from 'expo-secure-store'
import { z } from 'zod'

const key = 'steady.provider-sign-in'
const started = z.object({
  verifier: z.string().min(1),
  purpose: z.enum(['signIn', 'link']),
  until: z.number(),
})

/**
 * The secret of a sign-in the browser is open for. It lies where the session does and outlives the app, which
 * the system may end while the person is in the browser: the return still finishes the sign-in.
 */
export const providerSecret = {
  async read(): Promise<StartedProvider | null> {
    try {
      const raw = await SecureStore.getItemAsync(key)
      return raw === null ? null : (started.safeParse(JSON.parse(raw)).data ?? null)
    } catch {
      // One that cannot be read is as good as none: the person begins again.
      return null
    }
  },
  write(next: StartedProvider | null) {
    if (next === null) return SecureStore.deleteItemAsync(key)
    return SecureStore.setItemAsync(key, JSON.stringify(next), {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    })
  },
}
