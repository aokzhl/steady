import {
  AccountVerificationUnavailable,
  createNativeSession,
  EmailNotConfirmed,
  type Credentials,
  type Tokens,
} from '@steady/native-session'
import { createSessionApi, ServiceUnavailable } from '../api/session-api'
import { createAccountVault } from './account-vault'

export function createDesktopSession(origins: { sso: string; focus: string }) {
  const http = createSessionApi(origins)
  const vault = createAccountVault()
  const session = createNativeSession({
    vault,
    api: {
      ...http,
      async account(accessToken) {
        const account = await http.account(accessToken)
        if (account) await vault.confirmed(accessToken, account)
        return account
      },
      async signIn(credentials) {
        const tokens = await http.signIn(credentials)
        return tokens && vault.issued(tokens)
      },
      async refresh(refreshToken) {
        const tokens = await http.refresh(refreshToken)
        return tokens && vault.rotated(refreshToken, tokens)
      },
    },
  })
  return {
    ...session,
    /** Errors lose their class on the way to the renderer, so this one becomes an answer. */
    async signIn(credentials: Credentials) {
      try {
        return await session.signIn(credentials)
      } catch (error) {
        if (error instanceof EmailNotConfirmed) return 'emailNotConfirmed' as const
        throw error
      }
    },
    register: http.register,
    resendConfirmationCode: http.resendConfirmationCode,
    confirmEmail: http.confirmEmail,
    requestPasswordReset: http.requestPasswordReset,
    resetPassword: http.resetPassword,
    /**
     * Signs out and forgets the account. `closeTasks` runs once commands of the old scope are
     * refused, so none of them can reopen the account's tasks before the session ends.
     */
    async signOut(closeTasks?: () => Promise<void>) {
      vault.beginSignOut()
      try {
        await closeTasks?.()
        await session.signOut()
      } finally {
        await vault.endSignOut()
      }
    },
    /**
     * The account stored on this device, signed in or with a session sso closed: the one whose
     * unsent task changes a sign-out would leave behind.
     */
    async storedAccountId() {
      return (await vault.read()).owner?.id ?? null
    },
    taskOwner: vault.taskOwner,
    /** What the sign-in through Google needs of the session. Its tokens are a new login as those of a password. */
    forProvider: {
      authorized: session.authorized,
      withRefreshToken: session.withRefreshToken,
      isSignedIn: session.isSignedIn,
      discard: session.discard,
      open: (tokens: Tokens) => session.open(vault.issued(tokens)),
    },
    issueSyncToken: () => session.authorized((access) => http.syncToken(access)),
    /** Null when the session is closed. */
    issueAssistantToken: () => session.authorized((access) => http.assistantToken(access)),
    applyTaskChanges: http.applyTaskChanges,
    async getAccountContext() {
      const start = vault.generation
      let account
      try {
        account = await session.getAccount()
      } catch (error) {
        if (error instanceof ServiceUnavailable || error instanceof AccountVerificationUnavailable)
          return vault.context(null, true, start)
        if (vault.generation === start) vault.lock()
        throw error
      }
      return vault.context(account, false, start)
    },
  }
}
