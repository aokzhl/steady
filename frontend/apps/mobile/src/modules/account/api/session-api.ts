import { EmailNotConfirmed, httpsBase, type SessionApi } from '@steady/native-session'
import createClient from 'openapi-fetch'
import { z } from 'zod'
import type { TaskChangeOperation } from '@steady/task-sync'
import type { paths as FocusPaths } from '@steady/native-session/focus'
import type { paths as SsoPaths } from '@steady/native-session/sso'

import { account, exchangedToken, taskChangeOutcomes, tokenPair } from './session-schemas'

/** sso answers the same for every email, so none of these tells whether an account exists. */
export type CodeRequestOutcome =
  | { status: 'sent' }
  /** The last code still stands; the next one can be asked for in `seconds`. */
  | { status: 'wait'; seconds: number }
  | { status: 'invalidEmail' }
export type CodeOutcome = 'accepted' | 'wrongCode' | 'tooManyAttempts'
export type CodeEntry = { email: string; code: string; password: string }

export function createSessionApi(
  origins: { sso: string; focus: string },
  request: (input: Request) => Promise<Response>,
) {
  // Validate lazily so an unavailable service never prevents opening Today as a guest.
  const sso = () => createClient<SsoPaths>({ baseUrl: httpsBase(origins.sso), fetch: request })
  const focus = () =>
    createClient<FocusPaths>({ baseUrl: httpsBase(origins.focus), fetch: request })
  function parse<T>(result: { data?: unknown; response: Response }, schema: z.ZodType<T>) {
    if (result.response.status === 401) return null
    if (!result.response.ok) throw new Error('Сервис недоступен.')
    return schema.parse(result.data)
  }

  const session: SessionApi = {
    async signIn(credentials) {
      const result = await sso().POST('/sessions', { body: credentials })
      if (result.response.status === 403) throw new EmailNotConfirmed('Email не подтверждён.')
      return parse(result, tokenPair)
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
    async requestPasswordReset(email: string): Promise<CodeRequestOutcome> {
      const { response } = await sso().POST('/password-resets', { body: { email } })
      if (response.status === 202) return { status: 'sent' }
      if (response.status === 422) return { status: 'invalidEmail' }
      if (response.status === 429)
        return { status: 'wait', seconds: Number(response.headers.get('Retry-After')) || 60 }
      throw new Error('Не удалось отправить письмо с кодом.')
    },
    async resetPassword(entry: CodeEntry): Promise<CodeOutcome> {
      const { response } = await sso().POST('/password-resets/confirmation', { body: entry })
      if (response.status === 204) return 'accepted'
      if (response.status === 400) return 'wrongCode'
      if (response.status === 429) return 'tooManyAttempts'
      throw new Error('Не удалось проверить код.')
    },
    /** A PowerSync token for the device session; null when sso refuses the access token. */
    async syncToken(accessToken: string) {
      return parse(
        await sso().POST('/sync-tokens', { headers: { Authorization: 'Bearer ' + accessToken } }),
        exchangedToken,
      )
    },
    /** A token for the Assistant; null when sso refuses the access token. */
    async assistantToken(accessToken: string) {
      return parse(
        await sso().POST('/assistant-tokens', {
          headers: { Authorization: 'Bearer ' + accessToken },
        }),
        exchangedToken,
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
