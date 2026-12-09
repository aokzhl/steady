import {
  createNativeSession,
  type Account,
  type SessionState,
  type Tokens,
} from '@steady/native-session'
import { fetch as nativeFetch } from 'expo/fetch'
import * as SecureStore from 'expo-secure-store'
import { Platform } from 'react-native'
import { z } from 'zod'
import { createSessionApi, tokenPair } from './session-api'

const key = 'steady.native-session'
const storedSession = z.object({
  tokens: tokenPair.nullable(),
  pendingRevocations: z.array(z.string().min(1)),
  owner: z
    .object({ id: z.uuid(), email: z.string().min(1) })
    .nullable()
    .default(null),
})
type StoredSession = z.infer<typeof storedSession>
let saved: StoredSession | undefined
const owners = new WeakMap<Tokens, Account>()
let signingIn: Tokens | null = null

async function readVault(): Promise<StoredSession> {
  if (saved) return saved
  const raw = await SecureStore.getItemAsync(key)
  return (saved ??=
    raw === null
      ? { tokens: null, pendingRevocations: [], owner: null }
      : storedSession.parse(JSON.parse(raw)))
}

async function writeVault(state: SessionState) {
  // Keep the offline owner in the same Keychain item as its session, including on logout.
  let owner = null
  if (state.tokens) {
    owner = owners.get(state.tokens) ?? (saved?.tokens === state.tokens ? saved.owner : null)
  }
  const next = { ...state, owner }
  await SecureStore.setItemAsync(key, JSON.stringify(next), {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  })
  saved = next
  if (signingIn && state.pendingRevocations.includes(signingIn.refresh_token)) signingIn = null
}

export async function readLocalAccount() {
  const state = await readVault()
  return state.tokens ? state.owner : null
}

const host = Platform.OS === 'android' ? '10.0.2.2' : 'localhost'
const http = createSessionApi(
  {
    sso: process.env.EXPO_PUBLIC_STEADY_SSO_ORIGIN ?? `https://${host}:8001`,
    focus: process.env.EXPO_PUBLIC_STEADY_FOCUS_ORIGIN ?? `https://${host}:8002`,
  },
  (request) =>
    nativeFetch(request, {
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    }),
)

export const mobileSession = createNativeSession({
  vault: { read: readVault, write: writeVault },
  api: {
    ...http,
    async signIn(credentials) {
      signingIn = await http.signIn(credentials)
      return signingIn
    },
    async account(access) {
      const candidate = signingIn?.access_token === access ? signingIn : null
      try {
        const owner = await http.account(access)
        if (candidate && owner) owners.set(candidate, owner)
        return owner
      } finally {
        if (signingIn === candidate) signingIn = null
      }
    },
    async refresh(refreshToken) {
      const tokens = await http.refresh(refreshToken)
      if (tokens && saved?.tokens?.refresh_token === refreshToken && saved.owner) {
        owners.set(tokens, saved.owner)
      }
      return tokens
    },
  },
})
