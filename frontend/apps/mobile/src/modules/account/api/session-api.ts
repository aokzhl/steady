import {
  codeOutcome,
  codeRequestOutcome,
  EmailNotConfirmed,
  httpsBase,
  type CodeEntry,
  type Credentials,
  type SessionApi,
} from '@steady/native-session'
import createClient from 'openapi-fetch'
import { z } from 'zod'
import type { TaskChangeOperation } from '@steady/task-sync'
import type { paths as FocusPaths } from '@steady/native-session/focus'
import type { paths as SsoPaths } from '@steady/native-session/sso'

import { account, exchangedToken, taskChangeOutcomes, tokenPair } from './session-schemas'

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
    async register(credentials: Credentials) {
      const { response } = await sso().POST('/accounts', { body: credentials })
      return codeRequestOutcome(response)
    },
    async resendConfirmationCode(email: string) {
      const { response } = await sso().POST('/accounts/confirmation/code', { body: { email } })
      return codeRequestOutcome(response)
    },
    async confirmEmail(entry: CodeEntry) {
      const { response } = await sso().POST('/accounts/confirmation', { body: entry })
      return codeOutcome(response)
    },
    async requestPasswordReset(email: string) {
      const { response } = await sso().POST('/password-resets', { body: { email } })
      return codeRequestOutcome(response)
    },
    async resetPassword(entry: CodeEntry) {
      const { response } = await sso().POST('/password-resets/confirmation', { body: entry })
      return codeOutcome(response)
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
