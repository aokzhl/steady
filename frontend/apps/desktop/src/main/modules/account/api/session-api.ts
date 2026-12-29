import createClient from 'openapi-fetch'

import { exchangedToken, identity, taskChangeOutcomes, tokenPair } from './session-schemas'
import { EmailNotConfirmed, type Credentials, type SessionApi } from '@steady/native-session'
import type { TaskChangeOperation } from '@steady/task-sync'
import type { paths as FocusPaths } from '@steady/native-session/focus'
import type { paths as SsoPaths } from '@steady/native-session/sso'
import type { CodeEntry, CodeOutcome, CodeRequestOutcome } from '../../../../ipc'

export class ServiceUnavailable extends Error {}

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

function codeRequestOutcome(response: Response): CodeRequestOutcome {
  if (response.status === 202) return { status: 'sent' }
  // The password was checked before the request, so sso can only refuse the address.
  if (response.status === 422) return { status: 'invalidEmail' }
  if (response.status === 429)
    return { status: 'wait', seconds: Number(response.headers.get('Retry-After')) || 60 }
  throw new Error('Не удалось отправить письмо с кодом.')
}

function codeOutcome(response: Response): CodeOutcome {
  if (response.status === 204) return 'accepted'
  if (response.status === 400) return 'wrongCode'
  if (response.status === 429) return 'tooManyAttempts'
  throw new Error('Не удалось проверить код.')
}

/** The address of a service that takes a token or a password. */
export function httpsBase(value: string) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Для входа нужен HTTPS-адрес сервисов Steady.')
  }
  return url.href.replace(/\/$/, '')
}

export function createSessionApi(origins: { sso: string; focus: string }) {
  // Readiness can use local HTTP servers. Only credentialed requests require HTTPS.
  const sso = () =>
    createClient<SsoPaths>({
      baseUrl: httpsBase(origins.sso),
      fetch: fetchService,
      redirect: 'error',
    })
  const focus = () =>
    createClient<FocusPaths>({
      baseUrl: httpsBase(origins.focus),
      fetch: fetchService,
      redirect: 'error',
    })
  const session: SessionApi = {
    async account(accessToken) {
      const { data, response } = await focus().GET('/account', {
        headers: { Authorization: 'Bearer ' + accessToken },
        signal: AbortSignal.timeout(6000),
      })
      if (response.status === 401) return null
      checkService(response)
      return identity.parse(data)
    },
    async signIn(credentials) {
      const { data, response } = await sso().POST('/sessions', {
        body: credentials,
        signal: AbortSignal.timeout(10000),
      })
      if (response.status === 401) return null
      if (response.status === 403) throw new EmailNotConfirmed('Email не подтверждён.')
      if (!response.ok) throw new Error('Не удалось войти. Попробуйте ещё раз.')
      return tokenPair.parse(data)
    },
    async refresh(refreshToken) {
      const { data, response } = await sso().POST('/sessions/refresh', {
        body: { refresh_token: refreshToken },
        signal: AbortSignal.timeout(10000),
      })
      if (response.status === 401) return null
      checkService(response)
      return tokenPair.parse(data)
    },
    async revoke(refreshToken) {
      const { response } = await sso().POST('/sessions/logout', {
        body: { refresh_token: refreshToken },
        signal: AbortSignal.timeout(10000),
      })
      if (response.status !== 204) throw new Error('Не удалось подтвердить выход в sso.')
    },
  }
  return {
    ...session,
    async register(credentials: Credentials) {
      const { response } = await sso().POST('/accounts', {
        body: credentials,
        // sso waits up to 8 s for the mail service before it answers.
        signal: AbortSignal.timeout(15000),
      })
      return codeRequestOutcome(response)
    },
    async resendConfirmationCode(email: string) {
      const { response } = await sso().POST('/accounts/confirmation/code', {
        body: { email },
        signal: AbortSignal.timeout(10000),
      })
      return codeRequestOutcome(response)
    },
    async confirmEmail(entry: CodeEntry) {
      const { response } = await sso().POST('/accounts/confirmation', {
        body: entry,
        signal: AbortSignal.timeout(10000),
      })
      return codeOutcome(response)
    },
    async requestPasswordReset(email: string) {
      const { response } = await sso().POST('/password-resets', {
        body: { email },
        signal: AbortSignal.timeout(10000),
      })
      return codeRequestOutcome(response)
    },
    async resetPassword(entry: CodeEntry) {
      const { response } = await sso().POST('/password-resets/confirmation', {
        body: entry,
        signal: AbortSignal.timeout(10000),
      })
      return codeOutcome(response)
    },
    async syncToken(accessToken: string) {
      const { data, response } = await sso().POST('/sync-tokens', {
        headers: { Authorization: 'Bearer ' + accessToken },
        signal: AbortSignal.timeout(10000),
      })
      if (response.status === 401) return null
      checkService(response)
      return exchangedToken.parse(data)
    },
    async assistantToken(accessToken: string) {
      const { data, response } = await sso().POST('/assistant-tokens', {
        headers: { Authorization: 'Bearer ' + accessToken },
        signal: AbortSignal.timeout(10000),
      })
      if (response.status === 401) return null
      checkService(response)
      return exchangedToken.parse(data)
    },
    async applyTaskChanges(accessToken: string, operations: TaskChangeOperation[]) {
      const { data, response } = await focus().POST('/task-changes', {
        headers: { Authorization: 'Bearer ' + accessToken },
        body: { operations },
        signal: AbortSignal.timeout(10000),
      })
      if (response.status === 401) return null
      // Focus refused the transaction as invalid data: final, unlike the errors that throw.
      if (response.status === 422) return 'invalid' as const
      checkService(response)
      return taskChangeOutcomes.parse(data).outcomes
    },
  }
}
