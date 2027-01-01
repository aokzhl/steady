import { ProviderRefused, type ProviderApi, type SignInOutcome } from '../api/provider-api.ts'
import type {
  CodeAnswer,
  ProviderAnswer,
  ProviderFailure,
  ProviderPurpose,
  SignInMethods,
  StartedProvider,
} from '../model/provider.ts'
import type { Account, Tokens } from '../model/session-state.ts'
import type { createNativeSession, NewSession } from './create-native-session.ts'

type Session = Pick<
  ReturnType<typeof createNativeSession>,
  'authorized' | 'withRefreshToken' | 'isSignedIn' | 'discard'
> & {
  /** `open` of the session, after whatever the app notes of the tokens it will keep. */
  open(tokens: Tokens): Promise<NewSession | null>
}

/** What differs from app to app. */
export type ProviderPlatform = {
  /** What the app calls itself at sso, which sends the browser back to it. */
  app: 'mac' | 'iphone' | 'android'
  /** Where the browser comes back to, without its query: `app.steady.desktop:/sign-in`. */
  returnAddress: string
  /** Opens the page of Google in the browser of the system. */
  openBrowser(address: string): Promise<void>
  /**
   * Keeps the secret while the person is in the browser. One that outlives the app lets the return finish
   * after the app was closed meanwhile.
   */
  secret: {
    read(): Promise<StartedProvider | null>
    write(started: StartedProvider | null): Promise<void>
  }
  randomBytes(count: number): Uint8Array
  sha256(text: string): Promise<Uint8Array>
}

type ProviderSignInParts = ProviderPlatform & {
  api: ProviderApi
  session: Session
  /** Hears what a return from the browser came to. A return this app has not begun tells nothing. */
  onReturn: (purpose: ProviderPurpose, answer: ProviderAnswer) => void
}

/** How long a code of sso is good for after the person has signed in to Google, in seconds. */
const codeLifetime = 5 * 60

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')

const failure = (error: unknown): ProviderFailure => ({
  step: 'failed',
  reason: error instanceof ProviderRefused ? error.reason : 'failed',
})
const sessionEnded = () => new ProviderRefused('session_ended')

/**
 * The sign-in through Google and the ways to sign in, the same for every app. The tokens, the code of the
 * browser and the secrets stay here; the answers have none of them, so they may go to a window.
 */
export function createProviderSignIn({
  api,
  session,
  app,
  returnAddress,
  openBrowser,
  secret,
  randomBytes,
  sha256,
  onReturn,
}: ProviderSignInParts) {
  /** Another start or a cancel makes what the earlier one still brings worthless. */
  let attempt = 0
  /** What goes on with a sign-in that is not finished. */
  let pending: string | null = null
  let opened: NewSession | null = null
  let returning: Promise<unknown> = Promise.resolve()
  let storing: Promise<unknown> = Promise.resolve()

  /** The secret is written in the order the person did things. */
  function store<T>(operation: () => Promise<T>): Promise<T> {
    const result = storing.then(operation)
    storing = result.catch(() => {})
    return result
  }

  async function forget() {
    pending = null
    const left = opened
    opened = null
    await left?.drop()
  }

  async function answered(own: number, outcome: SignInOutcome): Promise<ProviderAnswer> {
    if (own !== attempt) {
      if (outcome.outcome === 'signed_in') await session.discard(outcome.tokens)
      return { step: 'failed', reason: 'cancelled' }
    }
    switch (outcome.outcome) {
      case 'linked':
        return { step: 'linked' }
      case 'account_missing':
        pending = outcome.pending
        return { step: 'accountMissing', email: outcome.email }
      case 'email_code_required':
        pending = outcome.pending
        return { step: 'emailCode', email: outcome.email }
      case 'signed_in': {
        pending = null
        const next = await session.open(outcome.tokens).catch(() => {
          throw new ProviderRefused('account_unconfirmed')
        })
        if (next && own !== attempt) await next.drop()
        if (!next || own !== attempt) return { step: 'failed', reason: 'cancelled' }
        opened = next
        return { step: 'opened', email: next.account.email, linked: outcome.linked }
      }
    }
  }

  /** Takes the next step of a sign-in that is not finished. */
  async function goOn(send: (pending: string) => Promise<SignInOutcome>): Promise<ProviderAnswer> {
    const own = attempt
    try {
      if (pending === null) throw new ProviderRefused('invalid_sign_in')
      return await answered(own, await send(pending))
    } catch (error) {
      return failure(error)
    }
  }

  async function takeReturn(code: string) {
    const own = attempt
    const started = await store(() => secret.read())
    if (!started || started.until < Date.now() || own !== attempt) return false
    const { purpose, verifier } = started
    const forgetSecret = () =>
      store(async () => {
        if (own === attempt) await secret.write(null)
      })
    // They have signed in otherwise meanwhile, and a link must not take them out of the account.
    if (purpose === 'signIn' && (await session.isSignedIn())) {
      await forgetSecret()
      return false
    }
    let answer: ProviderAnswer
    try {
      answer = await answered(own, await api.redeem(code, verifier))
    } catch (error) {
      answer = failure(error)
    }
    const reason = answer.step === 'failed' ? answer.reason : null
    if (reason === 'invalid_sign_in') return false
    // Without an answer that says so the code is not spent: the page in the browser can bring it again, and a
    // foreign one does not take the place of the real. A secret that could not be removed is of no use.
    if (reason !== 'offline' && reason !== 'failed') await forgetSecret().catch(() => {})
    if (own === attempt) onReturn(purpose, answer)
    return true
  }

  return {
    /** Opens the browser. Null once it is open: `onReturn` hears the rest. */
    async start(purpose: ProviderPurpose): Promise<ProviderFailure | null> {
      const own = ++attempt
      try {
        await forget()
        const verifier = base64url(randomBytes(32))
        const asked = { app, code_challenge: base64url(await sha256(verifier)) }
        const started =
          purpose === 'signIn'
            ? await api.start(asked)
            : await session.withRefreshToken((refresh_token) =>
                api.startLinking({ ...asked, refresh_token }),
              )
        if (!started) throw sessionEnded()
        const until = Date.now() + (started.expires_in + codeLifetime) * 1000
        await store(async () => {
          if (own === attempt) await secret.write({ verifier, purpose, until })
        })
        if (own !== attempt) return { step: 'failed', reason: 'cancelled' }
        try {
          await openBrowser(started.authorization_url)
        } catch {
          await store(() => secret.write(null))
          throw new ProviderRefused('no_browser')
        }
        return null
      } catch (error) {
        return failure(error)
      }
    },

    /** «Отмена», and whatever else leaves the sign-in where it is. */
    async cancel() {
      attempt++
      await Promise.all([store(() => secret.write(null)), forget()])
    },

    /** Before the app quits: closes a session that waits to be entered. A return can still start the app anew. */
    close: forget,

    /**
     * Takes the address the system has opened the app with. False if it is of no sign-in of this app: the code
     * is someone else's, used or too old. Nothing tells of it, and a sign-in that waits goes on waiting.
     */
    returned(address: string): Promise<boolean> {
      const code = address.startsWith(returnAddress + '?')
        ? /^code=([\w.~-]{1,256})$/.exec(address.slice(returnAddress.length + 1))?.[1]
        : undefined
      if (!code) return Promise.resolve(false)
      // The page of sso can open the app twice with one address: the second one finds no secret.
      const result = returning.then(() => takeReturn(code))
      returning = result.catch(() => {})
      return result
    },

    /** Sends the letter with the code for the email of Google, the first or one more. */
    async sendEmailCode(): Promise<CodeAnswer> {
      try {
        if (pending === null) throw new ProviderRefused('invalid_sign_in')
        await api.sendEmailCode(pending)
        return { step: 'sent' }
      } catch (error) {
        return codeFailure(error)
      }
    },
    confirmEmail: (code: string) => goOn((pending) => api.confirmEmail(pending, code)),
    /** «Создать аккаунт». Nothing else makes one. */
    createAccount: () => goOn((pending) => api.createAccount(pending)),

    /** Signs the device in to what was `opened`; null if it is gone. */
    async enter(): Promise<Account | null> {
      const next = opened
      opened = null
      return next ? next.enter() : null
    },

    /** «Войти в существующий»: links the chosen Google to the account the device has just entered. */
    async linkPending(): Promise<ProviderAnswer> {
      const own = pending
      pending = null
      try {
        if (own === null) throw new ProviderRefused('invalid_sign_in')
        if (!(await session.withRefreshToken((refresh) => api.linkPending(own, refresh))))
          throw sessionEnded()
        return { step: 'linked' }
      } catch (error) {
        return failure(error)
      }
    },

    async readMethods(): Promise<({ step: 'read' } & SignInMethods) | ProviderFailure> {
      try {
        const methods = await session.authorized(api.methods)
        if (!methods) throw sessionEnded()
        return { step: 'read', ...methods }
      } catch (error) {
        return failure(error)
      }
    },
    /** Every other device is signed out with it. */
    async unlink(): Promise<{ step: 'done' } | ProviderFailure> {
      try {
        if (!(await session.withRefreshToken(api.unlink))) throw sessionEnded()
        return { step: 'done' }
      } catch (error) {
        return failure(error)
      }
    },
    async requestPasswordCode(email: string): Promise<CodeAnswer> {
      try {
        await api.requestPasswordCode(email)
        return { step: 'sent' }
      } catch (error) {
        return codeFailure(error)
      }
    },
    /** Sets or changes the password. Every other device is signed out with it. */
    async setPassword(entry: {
      email: string
      code: string
      password: string
    }): Promise<{ step: 'done' } | ProviderFailure> {
      try {
        if (!(await session.withRefreshToken((refresh) => api.setPassword(entry, refresh))))
          throw sessionEnded()
        return { step: 'done' }
      } catch (error) {
        return failure(error)
      }
    },
  }
}

function codeFailure(error: unknown): CodeAnswer {
  if (error instanceof ProviderRefused && error.reason === 'too_many_codes')
    return { step: 'wait', seconds: error.seconds || 60 }
  const told = failure(error)
  return told.reason === 'failed' ? { ...told, reason: 'mail_unavailable' } : told
}
