import { createNativeSession } from '@steady/native-session'
import createClient from 'openapi-fetch'
import { z } from 'zod'

import { createAccountVault, tokenPair } from './account-vault'
import type { paths as FocusPaths } from '@steady/native-session/focus'
import type { paths as SsoPaths } from '@steady/native-session/sso'

const identity = z.object({ id: z.uuid(), email: z.string().min(1) })

function httpsBase(value: string) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Для входа нужен HTTPS-адрес сервисов Steady.')
  }
  return url.href.replace(/\/$/, '')
}

export function createDesktopSession(origins: { sso: string; focus: string }) {
  // Readiness can use local HTTP servers. Only credentialed requests require HTTPS.
  const sso = () => createClient<SsoPaths>({ baseUrl: httpsBase(origins.sso), redirect: 'error' })
  return createNativeSession({
    vault: createAccountVault(),
    api: {
      async account(accessToken) {
        const focus = createClient<FocusPaths>({ baseUrl: httpsBase(origins.focus) })
        const { data, response } = await focus.GET('/account', {
          headers: { Authorization: 'Bearer ' + accessToken },
          redirect: 'error',
          signal: AbortSignal.timeout(6000),
        })
        if (response.status === 401) return null
        if (!response.ok) throw new Error('Focus недоступен. Попробуйте ещё раз.')
        return identity.parse(data)
      },
      async signIn(credentials) {
        const { data, response } = await sso().POST('/sessions', {
          body: credentials,
          signal: AbortSignal.timeout(10000),
        })
        if (response.status === 401) return null
        if (!response.ok) throw new Error('Не удалось войти. Попробуйте ещё раз.')
        return tokenPair.parse(data)
      },
      async refresh(refreshToken) {
        const { data, response } = await sso().POST('/sessions/refresh', {
          body: { refresh_token: refreshToken },
          signal: AbortSignal.timeout(10000),
        })
        if (response.status === 401) return null
        if (!response.ok) throw new Error('Не удалось продлить вход. Попробуйте ещё раз.')
        return tokenPair.parse(data)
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
}
