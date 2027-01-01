import type { components } from '../generated/sso.d.ts'

type Schemas = components['schemas']

/** The refusals the contract of sso names. */
type NamedRefusal =
  | Schemas['RefusalDetail']['detail']
  | Schemas['WrongCodeDetail']['detail']
  | Schemas['TooManyCodesDetail']['detail']
  | Schemas['TooManyAttemptsDetail']['detail']
  | Schemas['ProviderUnavailableDetail']['detail']
  | Schemas['MailUnavailableDetail']['detail']

/** Why a step through Google came to nothing. */
export type ProviderProblem =
  | NamedRefusal
  /** sso has closed the session of this device. */
  | 'session_ended'
  /** There was no answer at all. */
  | 'offline'
  /** There was one, and it is none of the named. */
  | 'failed'
  /** The system has not opened the browser. */
  | 'no_browser'
  /** sso has opened a session, and Focus has not named its account: the sign-in is over and can begin again. */
  | 'account_unconfirmed'

// The record makes the compiler ask for a name the contract gets later.
const named: Record<NamedRefusal | 'session_ended', true> = {
  cancelled: true,
  provider_failed: true,
  email_unusable: true,
  linked_to_other_account: true,
  account_has_other_link: true,
  last_sign_in_method: true,
  invalid_sign_in: true,
  wrong_code: true,
  too_many_codes: true,
  too_many_attempts: true,
  provider_unavailable: true,
  mail_unavailable: true,
  session_ended: true,
}
export const isNamedRefusal = (name: string): name is keyof typeof named =>
  Object.hasOwn(named, name)

/** What the browser is open for: a sign-in, or linking Google to the account of this device. */
export type ProviderPurpose = 'signIn' | 'link'

export type ProviderFailure = { step: 'failed'; reason: ProviderProblem }
/** What a step came to. It has no token, code or secret: whoever shows it needs none. */
export type ProviderAnswer =
  /** sso has opened a session of the account with `email`; the device enters it with `enter`. */
  | {
      step: 'opened'
      email: string
      /** Google was linked to the account just now. */
      linked: boolean
    }
  /** The email of a Google that no account has. */
  | { step: 'accountMissing'; email: string }
  /** The email of a Google that does not vouch for it: a code from a letter has to. */
  | { step: 'emailCode'; email: string }
  | { step: 'linked' }
  | ProviderFailure

/** How a request for a letter with a code went. */
export type CodeAnswer = { step: 'sent' } | { step: 'wait'; seconds: number } | ProviderFailure

/** The ways into the account. */
export type SignInMethods = {
  /** Of the account. */
  email: string
  /** The linked Google, whose email may be unknown; null without one. */
  google: { email: string | null } | null
  password: boolean
}

/** A sign-in the browser is open for. The secret stays with the app that has made it. */
export type StartedProvider = {
  verifier: string
  purpose: ProviderPurpose
  /** When its return is of no use any more, in milliseconds since the epoch. */
  until: number
}
