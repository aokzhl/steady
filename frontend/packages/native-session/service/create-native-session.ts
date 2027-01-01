import type { Account, Credentials, Tokens, SessionState } from '../model/session-state.ts'
import type { SessionApi, SessionVault } from '../api/session-ports.ts'

export class AccountVerificationUnavailable extends Error {}

/** A session sso has just opened, for the account Focus named. It is not of this device until `enter`. */
export type NewSession = {
  account: Account
  /** Signs the device in to it; null if another sign-in or a sign-out came meanwhile. */
  enter(): Promise<Account | null>
  /** Closes it: the person has not gone on. */
  drop(): Promise<void>
}

function confirmedAccount(account: Account | null) {
  if (!account)
    throw new AccountVerificationUnavailable('Focus пока не подтвердил аккаунт. Повторите попытку.')
  return account
}

export function createNativeSession({ vault, api }: { vault: SessionVault; api: SessionApi }) {
  let saved: SessionState | undefined
  let writing: Promise<unknown> = Promise.resolve()
  const exchanges = new Map<Tokens, Promise<Tokens | null>>()
  let flushing: Promise<void> | undefined
  let presenting: Promise<unknown> = Promise.resolve()
  let generation = 0
  let signInAttempt = 0

  // Only vault operations are serialized. Focus reads and network exchanges stay outside.
  function withVault<T>(operation: (state: SessionState) => T | Promise<T>): Promise<T> {
    const result = writing.then(async () => {
      saved ??= await vault.read()
      return operation(saved)
    })
    writing = result.catch(() => {})
    return result
  }

  async function save(next: SessionState) {
    await vault.write(next)
    saved = next
  }

  async function drainRevocations() {
    for (;;) {
      const token = await withVault((state) => state.pendingRevocations[0])
      if (!token) return
      await api.revoke(token)
      await withVault((state) =>
        save({
          ...state,
          pendingRevocations: state.pendingRevocations.filter((pending) => pending !== token),
        }),
      )
    }
  }

  function flushRevocations() {
    return (flushing ??= drainRevocations().finally(() => {
      flushing = undefined
    }))
  }

  function retryRevocations() {
    // Delivery failure leaves the tombstone in the vault for the next connectivity event.
    if (saved?.pendingRevocations.length) void flushRevocations().catch(() => {})
  }

  async function replace(state: SessionState, tokens: Tokens | null) {
    const pending = new Set(state.pendingRevocations)
    if (state.tokens) pending.add(state.tokens.refresh_token)
    await save({ tokens, pendingRevocations: [...pending] })
    generation++
  }

  async function signOut() {
    signInAttempt++
    await withVault((state) => state.tokens && replace(state, null))
    retryRevocations()
  }

  /** Whatever presents the refresh token waits for its turn: sso refuses one that is exchanged. */
  function inTurn<T>(operation: () => Promise<T>): Promise<T> {
    const result = presenting.then(operation)
    presenting = result.catch(() => {})
    return result
  }

  function exchange(expired: Tokens) {
    return inTurn(async () => {
      // The user may have left the session before its turn.
      if (saved?.tokens !== expired) return null
      const tokens = await api.refresh(expired.refresh_token)
      return withVault(async (state) => {
        if (state.tokens !== expired) return null
        await save({ ...state, tokens })
        if (!tokens) generation++
        return tokens
      })
    })
  }

  /**
   * For a request that sso takes only with the refresh token. It answers null when sso has closed the
   * session, which then waits for a new sign-in, as after a renewal that was refused; null for a guest too.
   */
  function withRefreshToken<T>(request: (refreshToken: string) => Promise<T | null>) {
    return inTurn(async () => {
      const tokens = await withVault((state) => state.tokens)
      if (!tokens) return null
      const answer = await request(tokens.refresh_token)
      if (answer === null)
        await withVault(async (state) => {
          if (state.tokens !== tokens) return
          await save({ ...state, tokens: null })
          generation++
        })
      return answer
    })
  }

  function renew(expired: Tokens) {
    if (saved?.tokens !== expired) return saved?.tokens ?? null
    let pending = exchanges.get(expired)
    if (!pending) {
      pending = exchange(expired).finally(() => exchanges.delete(expired))
      exchanges.set(expired, pending)
    }
    return pending
  }

  // A request answers null for a rejected access token; one renewal is shared by parallel calls.
  async function authorized<T>(
    request: (accessToken: string) => Promise<T | null>,
    confirm: (retried: T | null) => T | null = (retried) => retried,
  ) {
    const { tokens, owner } = await withVault((state) => ({
      tokens: state.tokens,
      owner: generation,
    }))
    retryRevocations()
    if (!tokens) return null
    const result = await request(tokens.access_token)
    if (!(await withVault(() => owner === generation))) return null
    if (result !== null) return result
    const replacement = await renew(tokens)
    if (!replacement || generation !== owner) return null
    const retried = await request(replacement.access_token)
    return withVault(() => (owner === generation ? confirm(retried) : null))
  }

  function getAccount() {
    return authorized(api.account, confirmedAccount)
  }

  /** Closes a session that was never of this device, once sso can be reached. */
  async function discard(tokens: Tokens) {
    await withVault((state) =>
      save({
        ...state,
        pendingRevocations: [...state.pendingRevocations, tokens.refresh_token],
      }),
    )
    retryRevocations()
  }

  async function openFor(attempt: number, tokens: Tokens): Promise<NewSession | null> {
    let account: Account | null = null
    try {
      if (attempt === signInAttempt) account = await api.account(tokens.access_token)
    } finally {
      // Even a cancelled login may already have opened a session at sso.
      if (!account || attempt !== signInAttempt) await discard(tokens)
    }
    if (attempt !== signInAttempt) return null
    const confirmed = confirmedAccount(account)
    return {
      account: confirmed,
      async enter() {
        const isEntered = await withVault(async (state) => {
          if (attempt !== signInAttempt) return false
          await replace(state, tokens)
          return true
        })
        if (!isEntered) await discard(tokens)
        retryRevocations()
        return isEntered && attempt === signInAttempt ? confirmed : null
      },
      drop: () => discard(tokens),
    }
  }

  /** Asks Focus whose the tokens are that sso has issued for a sign-in other than by password. */
  function open(tokens: Tokens) {
    return openFor(++signInAttempt, tokens)
  }

  async function signIn(credentials: Credentials) {
    const attempt = ++signInAttempt
    const tokens = await api.signIn(credentials)
    const opened = tokens && (await openFor(attempt, tokens))
    return opened ? opened.enter() : null
  }

  /** Whether the device has a session, as far as it knows itself. */
  function isSignedIn() {
    return withVault((state) => state.tokens !== null)
  }

  return {
    ...{ getAccount, authorized, withRefreshToken, isSignedIn },
    ...{ signIn, open, discard, signOut, flushRevocations },
  }
}
