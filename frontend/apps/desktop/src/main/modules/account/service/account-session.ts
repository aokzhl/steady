import { AccountVerificationUnavailable, createNativeSession } from '@steady/native-session'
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
    async signOut() {
      vault.beginSignOut()
      try {
        await session.signOut()
      } finally {
        await vault.endSignOut()
      }
    },
    taskOwner: vault.taskOwner,
    issueSyncToken: () => session.authorized((access) => http.syncToken(access)),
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
