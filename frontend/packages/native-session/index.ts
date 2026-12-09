export type Credentials = { email: string; password: string }
export type Account = { id: string; email: string }
export type Tokens = { access_token: string; refresh_token: string }
export type SessionState = { tokens: Tokens | null; pendingRevocations: string[] }

export type SessionVault = {
  read(): Promise<SessionState>
  write(state: SessionState): Promise<void>
}

export type SessionApi = {
  signIn(credentials: Credentials): Promise<Tokens | null>
  refresh(refreshToken: string): Promise<Tokens | null>
  account(accessToken: string): Promise<Account | null>
  revoke(refreshToken: string): Promise<void>
}

export class AccountVerificationUnavailable extends Error {}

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

  async function exchange(expired: Tokens) {
    const tokens = await api.refresh(expired.refresh_token)
    return withVault(async (state) => {
      if (state.tokens !== expired) return null
      await save({ ...state, tokens })
      if (!tokens) generation++
      return tokens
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

  async function getAccount() {
    const { tokens, owner } = await withVault((state) => ({
      tokens: state.tokens,
      owner: generation,
    }))
    retryRevocations()
    if (!tokens) return null
    const account = await api.account(tokens.access_token)
    if (!(await withVault(() => owner === generation))) return null
    if (account) return account
    const replacement = await renew(tokens)
    if (!replacement || generation !== owner) return null
    const result = await api.account(replacement.access_token)
    return withVault(() => (owner === generation ? confirmedAccount(result) : null))
  }

  async function signIn(credentials: Credentials) {
    const attempt = ++signInAttempt
    const tokens = await api.signIn(credentials)
    if (!tokens) return null
    let account: Account | null = null
    try {
      if (attempt === signInAttempt) account = await api.account(tokens.access_token)
    } finally {
      await withVault((state) => {
        if (account && attempt === signInAttempt) return replace(state, tokens)
        // Even a cancelled login may already have opened a session at sso.
        return save({
          ...state,
          pendingRevocations: [...state.pendingRevocations, tokens.refresh_token],
        })
      })
      retryRevocations()
    }
    return attempt === signInAttempt ? confirmedAccount(account) : null
  }

  return { getAccount, signIn, signOut, flushRevocations }
}
