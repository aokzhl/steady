import {
  createNativeSession,
  type Account,
  type SessionState,
  type Tokens,
} from '@steady/native-session'
import { sessionClient, syncOrigin } from '../api/session-client'
import { readStoredSession, writeStoredSession, type StoredSession } from '../api/session-storage'

let saved: StoredSession | undefined
const owners = new WeakMap<Tokens, Account>()
let signingIn: Tokens | null = null

async function readVault(): Promise<StoredSession> {
  if (saved) return saved
  const stored = await readStoredSession()
  return (saved ??= stored)
}

async function writeVault(state: SessionState) {
  // Keep the offline owner in the same Keychain item as its session, including on logout.
  let owner = null
  if (state.tokens) {
    owner = owners.get(state.tokens) ?? (saved?.tokens === state.tokens ? saved.owner : null)
  }
  const next = { ...state, owner }
  await writeStoredSession(next)
  saved = next
  if (signingIn && state.pendingRevocations.includes(signingIn.refresh_token)) signingIn = null
}

export async function readLocalAccount() {
  const state = await readVault()
  return state.tokens ? state.owner : null
}

export const mobileSession = createNativeSession({
  vault: { read: readVault, write: writeVault },
  api: {
    ...sessionClient,
    async signIn(credentials) {
      signingIn = await sessionClient.signIn(credentials)
      return signingIn
    },
    async account(access) {
      const candidate = signingIn?.access_token === access ? signingIn : null
      try {
        const owner = await sessionClient.account(access)
        if (candidate && owner) owners.set(candidate, owner)
        return owner
      } finally {
        if (signingIn === candidate) signingIn = null
      }
    },
    async refresh(refreshToken) {
      const tokens = await sessionClient.refresh(refreshToken)
      if (tokens && saved?.tokens?.refresh_token === refreshToken && saved.owner) {
        owners.set(tokens, saved.owner)
      }
      return tokens
    },
  },
})

/** The device session as the account task space uses it: PowerSync and Focus tokens of one session. */
export const taskSyncSession = {
  endpoint: syncOrigin,
  issueSyncToken: () => mobileSession.authorized((access) => sessionClient.syncToken(access)),
  authorized: mobileSession.authorized,
  applyTaskChanges: sessionClient.applyTaskChanges,
}
