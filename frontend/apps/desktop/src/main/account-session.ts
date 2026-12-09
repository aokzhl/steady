import { AccountVerificationUnavailable, createNativeSession } from '@steady/native-session'
import createClient from 'openapi-fetch'

import { createAccountVault, identity, tokenPair } from './account-vault'
import type { paths as FocusPaths } from '@steady/native-session/focus'
import type { paths as SsoPaths } from '@steady/native-session/sso'

class ServiceUnavailable extends Error {}

async function fetchService(request: Request) {
  try {
    return await fetch(request)
  } catch {
    throw new ServiceUnavailable('Сервис недоступен.')
  }
}

function checkService(response: Response) {
  if (response.status >= 500 || response.status === 408 || response.status === 429)
    throw new ServiceUnavailable('Сервис временно недоступен.')
  if (!response.ok) throw new Error('Сервис отклонил запрос.')
}

function httpsBase(value: string) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Для входа нужен HTTPS-адрес сервисов Steady.')
  }
  return url.href.replace(/\/$/, '')
}

export function createDesktopSession(origins: { sso: string; focus: string }) {
  // Readiness can use local HTTP servers. Only credentialed requests require HTTPS.
  const sso = () =>
    createClient<SsoPaths>({
      baseUrl: httpsBase(origins.sso),
      fetch: fetchService,
      redirect: 'error',
    })
  const vault = createAccountVault()
  const session = createNativeSession({
    vault,
    api: {
      async account(accessToken) {
        const focus = createClient<FocusPaths>({
          baseUrl: httpsBase(origins.focus),
          fetch: fetchService,
        })
        const { data, response } = await focus.GET('/account', {
          headers: { Authorization: 'Bearer ' + accessToken },
          redirect: 'error',
          signal: AbortSignal.timeout(6000),
        })
        if (response.status === 401) return null
        checkService(response)
        const account = identity.parse(data)
        await vault.confirmed(accessToken, account)
        return account
      },
      async signIn(credentials) {
        const { data, response } = await sso().POST('/sessions', {
          body: credentials,
          signal: AbortSignal.timeout(10000),
        })
        if (response.status === 401) return null
        if (!response.ok) throw new Error('Не удалось войти. Попробуйте ещё раз.')
        return vault.issued(tokenPair.parse(data))
      },
      async refresh(refreshToken) {
        const { data, response } = await sso().POST('/sessions/refresh', {
          body: { refresh_token: refreshToken },
          signal: AbortSignal.timeout(10000),
        })
        if (response.status === 401) return null
        checkService(response)
        return vault.rotated(refreshToken, tokenPair.parse(data))
      },
      async revoke(refreshToken) {
        const { response } = await sso().POST('/sessions/logout', {
          body: { refresh_token: refreshToken },
          signal: AbortSignal.timeout(10000),
        })
        if (response.status !== 204) throw new Error('Не удалось подтвердить выход в sso.')
      },
    },
  })
  return {
    ...session,
    signOut() {
      vault.beginSignOut()
      return session.signOut()
    },
    taskOwner: vault.taskOwner,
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
