import type { SessionApi } from '@steady/native-session'
import createClient from 'openapi-fetch'
import { z } from 'zod'
import type { TaskChangeOperation } from '@steady/task-sync'
import type { paths as FocusPaths } from '@steady/native-session/focus'
import type { paths as SsoPaths } from '@steady/native-session/sso'

import { account, syncToken, taskChangeOutcomes, tokenPair } from './session-schemas'

function httpsOrigin(value: string) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Для входа нужен HTTPS-адрес сервисов Steady.')
  }
  return url.href.replace(/\/$/, '')
}

export function createSessionApi(
  origins: { sso: string; focus: string },
  request: (input: Request) => Promise<Response>,
) {
  // Validate lazily so an unavailable service never prevents opening Today as a guest.
  const sso = () => createClient<SsoPaths>({ baseUrl: httpsOrigin(origins.sso), fetch: request })
  const focus = () =>
    createClient<FocusPaths>({ baseUrl: httpsOrigin(origins.focus), fetch: request })
  function parse<T>(result: { data?: unknown; response: Response }, schema: z.ZodType<T>) {
    if (result.response.status === 401) return null
    if (!result.response.ok) throw new Error('Сервис недоступен.')
    return schema.parse(result.data)
  }

  const session: SessionApi = {
    async signIn(credentials) {
      return parse(await sso().POST('/sessions', { body: credentials }), tokenPair)
    },
    async refresh(refreshToken) {
      return parse(
        await sso().POST('/sessions/refresh', { body: { refresh_token: refreshToken } }),
        tokenPair,
      )
    },
    async account(accessToken) {
      return parse(
        await focus().GET('/account', { headers: { Authorization: 'Bearer ' + accessToken } }),
        account,
      )
    },
    async revoke(refreshToken) {
      const { response } = await sso().POST('/sessions/logout', {
        body: { refresh_token: refreshToken },
      })
      if (response.status !== 204) throw new Error('Сервис не подтвердил выход.')
    },
  }
  return {
    ...session,
    /** A PowerSync token for the device session; null when sso refuses the access token. */
    async syncToken(accessToken: string) {
      return parse(
        await sso().POST('/sync-tokens', { headers: { Authorization: 'Bearer ' + accessToken } }),
        syncToken,
      )
    },
    /**
     * One upload transaction for Focus. A 422 refuses it as invalid data, which is final;
     * any other answer but 401 or success throws and keeps it queued.
     */
    async applyTaskChanges(accessToken: string, operations: TaskChangeOperation[]) {
      const result = await focus().POST('/task-changes', {
        headers: { Authorization: 'Bearer ' + accessToken },
        body: { operations },
      })
      if (result.response.status === 422) return 'invalid' as const
      const outcomes = parse(result, taskChangeOutcomes)
      return outcomes && outcomes.outcomes
    },
  }
}
