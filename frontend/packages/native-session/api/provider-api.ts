import createClient from 'openapi-fetch'
import { z } from 'zod'
import type { paths } from '../generated/sso.d.ts'
import { httpsBase } from '../model/https-base.ts'
import { isNamedRefusal, type ProviderProblem, type SignInMethods } from '../model/provider.ts'

/** Ends a step that came to nothing. Like all of its kind it loses its class on the way to another process. */
export class ProviderRefused extends Error {
  readonly reason: ProviderProblem
  /** When to ask for the next code, in seconds; 0 without a wait. */
  readonly seconds: number

  constructor(reason: ProviderProblem, seconds = 0) {
    super(reason)
    this.reason = reason
    this.seconds = seconds
  }
}

const unfinished = { pending: z.string().min(1), email: z.string().min(1) }
const signInOutcome = z.discriminatedUnion('outcome', [
  z.object({
    outcome: z.literal('signed_in'),
    tokens: z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1) }),
    // sso of before did not tell it.
    linked: z.boolean().default(false),
  }),
  z.object({ outcome: z.literal('linked') }),
  z.object({ outcome: z.literal('account_missing'), ...unfinished }),
  z.object({ outcome: z.literal('email_code_required'), ...unfinished }),
])
export type SignInOutcome = z.infer<typeof signInOutcome>
const startedSignIn = z.object({
  authorization_url: z.string().min(1),
  expires_in: z.number().int().positive(),
})
const methodList = z.object({
  email: z.string().min(1),
  // Apple comes next, and an app of before must still show the rest.
  methods: z.array(z.object({ kind: z.string(), email: z.string().nullish() })),
})
const refusal = z.object({ detail: z.string() })

type Answered = { data?: unknown; error?: unknown; response: Response }

function refused({ error, response }: Answered): ProviderRefused {
  const { data } = refusal.safeParse(error)
  const seconds = Number(response.headers.get('Retry-After')) || 0
  if (data && isNamedRefusal(data.detail)) return new ProviderRefused(data.detail, seconds)
  return new ProviderRefused('failed', seconds)
}

function read<T>(schema: z.ZodType<T>, answer: Answered): T {
  if (!answer.response.ok) throw refused(answer)
  const { data } = schema.safeParse(answer.data)
  // The error of the schema would quote the tokens.
  if (data === undefined) throw new ProviderRefused('failed')
  return data
}

/** Null when sso has closed the session whose refresh token was sent. */
const ofSession = <T>(schema: z.ZodType<T>, answer: Answered) =>
  answer.response.status === 401 ? null : read(schema, answer)

const nothing = z.unknown().transform(() => 'done' as const)

type ProviderApiPorts = {
  /** The address of sso. */
  origin: string
  /** Sends a request and gives up after a while, by an `AbortSignal`. It follows no redirect. */
  fetch: (request: Request) => Promise<Response>
}

/** The exchange with sso about Google and the ways to sign in, the same for every app. */
export function createProviderApi({ origin, fetch }: ProviderApiPorts) {
  async function send(request: Request) {
    try {
      return await fetch(request)
    } catch (error) {
      const name = error instanceof Error ? error.name : ''
      // sso that is slow to answer is no missing network.
      throw new ProviderRefused(
        name === 'TimeoutError' || name === 'AbortError' ? 'failed' : 'offline',
      )
    }
  }
  const sso = () =>
    createClient<paths>({ baseUrl: httpsBase(origin), fetch: send, redirect: 'error' })
  const google = { params: { path: { provider: 'google' } } } as const

  return {
    async start(
      body: paths['/sign-in/{provider}/start']['post']['requestBody']['content']['application/json'],
    ) {
      return read(startedSignIn, await sso().POST('/sign-in/{provider}/start', { ...google, body }))
    },
    async startLinking(
      body: paths['/account/sign-in-methods/{provider}/start']['post']['requestBody']['content']['application/json'],
    ) {
      return ofSession(
        startedSignIn,
        await sso().POST('/account/sign-in-methods/{provider}/start', { ...google, body }),
      )
    },
    async redeem(code: string, verifier: string) {
      const body = { code, code_verifier: verifier }
      return read(signInOutcome, await sso().POST('/sign-in/result', { body }))
    },
    async sendEmailCode(pending: string) {
      read(nothing, await sso().POST('/sign-in/email-code', { body: { pending } }))
    },
    async confirmEmail(pending: string, code: string) {
      const body = { pending, code }
      return read(signInOutcome, await sso().POST('/sign-in/email-code/confirmation', { body }))
    },
    async createAccount(pending: string) {
      return read(signInOutcome, await sso().POST('/sign-in/account', { body: { pending } }))
    },
    async linkPending(pending: string, refresh_token: string) {
      const body = { pending, refresh_token }
      return ofSession(nothing, await sso().POST('/account/sign-in-methods', { body }))
    },
    async unlink(refresh_token: string) {
      const body = { refresh_token }
      return ofSession(
        nothing,
        await sso().POST('/account/sign-in-methods/{provider}/removal', { ...google, body }),
      )
    },
    /** Null when the access token has to be renewed. */
    async methods(accessToken: string): Promise<SignInMethods | null> {
      const answer = await sso().GET('/account/sign-in-methods', {
        headers: { Authorization: 'Bearer ' + accessToken },
      })
      const list = ofSession(methodList, answer)
      if (!list) return null
      const linked = list.methods.find(({ kind }) => kind === 'google')
      return {
        email: list.email,
        google: linked ? { email: linked.email ?? null } : null,
        password: list.methods.some(({ kind }) => kind === 'password'),
      }
    },
    /** The letter with the code that sets a password. */
    async requestPasswordCode(email: string) {
      const answer = await sso().POST('/password-resets', { body: { email } })
      // These two are older than the names of the refusals.
      const { status, headers } = answer.response
      if (status === 429)
        throw new ProviderRefused('too_many_codes', Number(headers.get('Retry-After')) || 60)
      if (!answer.response.ok) throw new ProviderRefused('mail_unavailable')
    },
    /** Sets the password and closes every other session of the account. */
    async setPassword(
      entry: { email: string; code: string; password: string },
      refresh_token: string,
    ) {
      const body = { ...entry, refresh_token }
      const answer = await sso().POST('/password-resets/confirmation', { body })
      const { status } = answer.response
      if (status === 400) throw new ProviderRefused('wrong_code')
      if (status === 429) throw new ProviderRefused('too_many_attempts')
      return ofSession(nothing, answer)
    },
  }
}
export type ProviderApi = ReturnType<typeof createProviderApi>
