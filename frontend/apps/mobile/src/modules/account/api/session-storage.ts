import * as SecureStore from 'expo-secure-store'
import { z } from 'zod'
import { account, tokenPair } from './session-schemas'

const key = 'steady.native-session'
const storedSession = z.object({
  tokens: tokenPair.nullable(),
  pendingRevocations: z.array(z.string().min(1)),
  owner: account.nullable().default(null),
})
export type StoredSession = z.infer<typeof storedSession>

export async function readStoredSession(): Promise<StoredSession> {
  const raw = await SecureStore.getItemAsync(key)
  return raw === null
    ? { tokens: null, pendingRevocations: [], owner: null }
    : storedSession.parse(JSON.parse(raw))
}

export function writeStoredSession(next: StoredSession) {
  return SecureStore.setItemAsync(key, JSON.stringify(next), {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  })
}
