import { createHash, randomUUID } from 'node:crypto'
import { act } from '@testing-library/react-native'

type Answer = { status: number; body?: unknown; headers?: Record<string, string> }
type Sent = { path: string; body: Record<string, string>; access: string | null }
export type Google = { email: string; vouches?: boolean; refusal?: string }

export const mailCode = '246810'

/**
 * sso and Focus for the tests of the page of the account: registration, sign-in by a password and through
 * Google, and the ways to sign in. `googleReturns` is the person in the browser.
 */
export function fakeSso() {
  const keychain = new Map<string, string>()
  let accounts: { id: string; email: string; password: string | null; google: string | null }[] = []
  let unconfirmed = new Map<string, string>()
  let access = new Map<string, string>()
  let refresh = new Map<string, string>()
  let signs = new Map<string, Google & { challenge: string; link: string | null }>()
  let started: { challenge: string; link: string | null } | null = null
  const sso = {
    /** What the secure store of the phone keeps. */
    keychain,
    sent: [] as Sent[],
    /** What is answered instead of the usual answer to a path, one for each request. */
    answers: {} as Record<string, (() => Answer)[]>,
    revoked: [] as string[],
    get accounts() {
      return accounts
    },
    reset() {
      keychain.clear()
      accounts = []
      unconfirmed = new Map()
      access = new Map()
      refresh = new Map()
      signs = new Map()
      started = null
      sso.sent = []
      sso.answers = {}
      sso.revoked = []
    },
    add(email: string, { password = null, google = null }: Partial<(typeof accounts)[0]> = {}) {
      const account = { id: randomUUID(), email, password, google }
      accounts.push(account)
      return { id: account.id, email }
    },
    /** As a password reset on another device. */
    closeSessions() {
      access.clear()
      refresh.clear()
    },
    sentTo: (path: string) => sso.sent.filter((it) => it.path === path).map(({ body }) => body),
    /** The address the browser comes back with once the person has chosen a Google. */
    googleReturns(google: Google) {
      const code = randomUUID()
      signs.set(code, { ...google, ...started! })
      return 'app.steady.mobile:/sign-in?code=' + code
    },
    async fetch(request: Request): Promise<Response> {
      const path = new URL(request.url).pathname
      const body = (
        request.method === 'POST' ? JSON.parse((await request.text()) || '{}') : {}
      ) as Record<string, string>
      const token = request.headers.get('authorization')?.replace('Bearer ', '') ?? null
      sso.sent.push({ path, body, access: token })
      const {
        status,
        body: data,
        headers,
      } = (sso.answers[path]?.shift() ?? answer)(path, body, token)
      return new Response(data === undefined ? null : JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json', ...headers },
      })
    },
  }
  const find = (id: string | undefined) => accounts.find((it) => it.id === id)
  const refuse = (status: number, detail: string): Answer => ({ status, body: { detail } })
  function issue(id: string) {
    const tokens = {
      access_token: 'access-' + randomUUID(),
      refresh_token: 'refresh-' + randomUUID(),
    }
    access.set(tokens.access_token, id)
    refresh.set(tokens.refresh_token, id)
    return tokens
  }
  function goOn(outcome: string, sign: Google): Answer {
    const pending = 'pending-' + randomUUID()
    signs.set(pending, { ...sign, challenge: '', link: null })
    return { status: 200, body: { outcome, pending, email: sign.email, expires_in: 1800 } }
  }
  function settle(sign: Google): Answer {
    const account =
      accounts.find((it) => it.google === sign.email) ??
      accounts.find((it) => it.email === sign.email)
    if (!account) return goOn('account_missing', sign)
    if (account.google && account.google !== sign.email)
      return refuse(409, 'account_has_other_link')
    const linked = account.google === null
    account.google = sign.email
    return { status: 200, body: { outcome: 'signed_in', tokens: issue(account.id), linked } }
  }
  function link(id: string, email: string, done: Answer): Answer {
    const account = find(id)!
    const owner = accounts.find((it) => it.google === email)
    if (owner && owner !== account) return refuse(409, 'linked_to_other_account')
    if (account.google && account.google !== email) return refuse(409, 'account_has_other_link')
    account.google = email
    return done
  }
  function start(body: Record<string, string>, account: string | null): Answer {
    started = { challenge: body.code_challenge!, link: account }
    return {
      status: 200,
      body: { authorization_url: 'https://accounts.google.com/auth?state=1', expires_in: 900 },
    }
  }

  function answer(path: string, body: Record<string, string>, token: string | null): Answer {
    const owner = refresh.get(body.refresh_token ?? '')
    const sign = signs.get(body.pending ?? body.code ?? '')
    switch (path) {
      case '/account': {
        const account = find(access.get(token ?? ''))
        return account
          ? { status: 200, body: { id: account.id, email: account.email } }
          : { status: 401 }
      }
      case '/accounts':
        unconfirmed.set(body.email!, body.password!)
        return { status: 202 }
      case '/accounts/confirmation/code':
      case '/password-resets':
      case '/sign-in/email-code':
        return { status: 202 }
      case '/accounts/confirmation':
      case '/password-resets/confirmation': {
        if (body.code !== mailCode) return { status: 400 }
        unconfirmed.delete(body.email!)
        const account = accounts.find((it) => it.email === body.email)
        if (account) account.password = body.password!
        else sso.add(body.email!, { password: body.password! })
        return { status: 204 }
      }
      case '/sessions': {
        if (unconfirmed.get(body.email!) === body.password)
          return refuse(403, 'email_not_confirmed')
        const account = accounts.find((it) => it.email === body.email)
        if (!account?.password || account.password !== body.password) return { status: 401 }
        return { status: 200, body: issue(account.id) }
      }
      case '/sessions/refresh':
        return owner ? { status: 200, body: issue(owner) } : { status: 401 }
      case '/sessions/logout':
        sso.revoked.push(body.refresh_token!)
        refresh.delete(body.refresh_token!)
        return { status: 204 }
      case '/sign-in/google/start':
        return start(body, null)
      case '/account/sign-in-methods/google/start':
        return owner ? start(body, owner) : refuse(401, 'session_ended')
      case '/sign-in/result': {
        const challenge = createHash('sha256').update(body.code_verifier!).digest('base64url')
        if (!sign || sign.challenge !== challenge) return refuse(400, 'invalid_sign_in')
        signs.delete(body.code!)
        if (sign.refusal) return refuse(409, sign.refusal)
        if (sign.link)
          return link(sign.link, sign.email, { status: 200, body: { outcome: 'linked' } })
        return sign.vouches === false ? goOn('email_code_required', sign) : settle(sign)
      }
      case '/sign-in/email-code/confirmation': {
        const waits = signs.get(body.pending!)
        if (!waits) return refuse(400, 'invalid_sign_in')
        return body.code === mailCode ? settle(waits) : refuse(400, 'wrong_code')
      }
      case '/sign-in/account': {
        if (!sign) return refuse(400, 'invalid_sign_in')
        signs.delete(body.pending!)
        const { id } = sso.add(sign.email, { google: sign.email })
        return { status: 200, body: { outcome: 'signed_in', tokens: issue(id), linked: false } }
      }
      case '/account/sign-in-methods': {
        if (token !== null) {
          const account = find(access.get(token))
          if (!account) return { status: 401, body: { detail: 'Invalid access token' } }
          const methods = [
            ...(account.password ? [{ kind: 'password' }] : []),
            ...(account.google ? [{ kind: 'google', email: account.google }] : []),
          ]
          return { status: 200, body: { email: account.email, methods } }
        }
        if (!owner) return refuse(401, 'session_ended')
        return sign ? link(owner, sign.email, { status: 204 }) : refuse(400, 'invalid_sign_in')
      }
      case '/account/sign-in-methods/google/removal': {
        const account = find(owner)
        if (!account) return refuse(401, 'session_ended')
        if (!account.password) return refuse(409, 'last_sign_in_method')
        account.google = null
        return { status: 204 }
      }
      default:
        return { status: 404 }
    }
  }
  return sso
}
export const offline = () => {
  throw new TypeError('Network unavailable')
}

/** Lets the requests that are on their way, and what follows from them, come to their end. */
export const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 30; turn++) await new Promise((resolve) => setImmediate(resolve))
  })
