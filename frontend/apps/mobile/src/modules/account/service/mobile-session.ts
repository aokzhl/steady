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
// Set during a sign-out, which forgets the account; sso closing the session keeps it.
let signingOut = false

async function readVault(): Promise<StoredSession> {
  if (saved) return saved
  const stored = await readStoredSession()
  return (saved ??= stored)
}

async function writeVault(state: SessionState) {
  // Keep the offline owner in the same Keychain item as its session. Without tokens it stays
  // as the account to sign in again, with its local tasks, unless the user signed out.
  let owner = signingOut ? null : (saved?.owner ?? null)
  if (state.tokens) {
    owner = owners.get(state.tokens) ?? (saved?.tokens === state.tokens ? saved.owner : null)
  }
  const next = { ...state, owner }
  await writeStoredSession(next)
  saved = next
  if (signingIn && state.pendingRevocations.includes(signingIn.refresh_token)) signingIn = null
}

/** The signed-in account, or the one whose session sso closed and that waits for a sign-in. */
export async function readLocalAccount() {
  const state = await readVault()
  return {
    account: state.tokens ? state.owner : null,
    lapsed: state.tokens ? null : state.owner,
  }
}

/** Signs out and forgets the account, also one whose session sso had already closed. */
export async function signOutDevice() {
  signingOut = true
  try {
    await mobileSession.signOut()
    const state = await readVault()
    if (!state.tokens && state.owner) await writeVault(state)
  } finally {
    signingOut = false
  }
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

/** What the sign-in through Google needs of the session. Its tokens are a new login as those of a password. */
export const sessionForProvider = {
  authorized: mobileSession.authorized,
  withRefreshToken: mobileSession.withRefreshToken,
  isSignedIn: mobileSession.isSignedIn,
  discard: mobileSession.discard,
  open(tokens: Tokens) {
    signingIn = tokens
    return mobileSession.open(tokens)
  },
}

/** The device session as the account task space uses it: PowerSync and Focus tokens of one session. */
export const taskSyncSession = {
  endpoint: syncOrigin,
  issueSyncToken: () => mobileSession.authorized((access) => sessionClient.syncToken(access)),
  authorized: mobileSession.authorized,
  applyTaskChanges: sessionClient.applyTaskChanges,
}

/** A token of the device session for the Assistant; null when the session is closed. */
export const issueAssistantToken = () =>
  mobileSession.authorized((access) => sessionClient.assistantToken(access))
