import type { Credentials } from '../model/session-state.ts'

/** sso answers the same for every email, so none of these tells whether an account exists. */
export type CodeRequestOutcome =
  | { status: 'sent' }
  /** The last code still stands; the next one can be asked for in `seconds`. */
  | { status: 'wait'; seconds: number }
  | { status: 'invalidEmail' }
/** sso gives the same answer for a wrong, used or too old code. */
export type CodeOutcome = 'accepted' | 'wrongCode' | 'tooManyAttempts'
/** The code proves the email, and the account gets the password that came with it. */
export type CodeEntry = Credentials & { code: string }

/** What sso answers to a request for a letter with a code, of a registration or of a new password. */
export function codeRequestOutcome(response: Response): CodeRequestOutcome {
  if (response.status === 202) return { status: 'sent' }
  // The password was checked before the request, so sso can only refuse the address.
  if (response.status === 422) return { status: 'invalidEmail' }
  if (response.status === 429)
    return { status: 'wait', seconds: Number(response.headers.get('Retry-After')) || 60 }
  throw new Error('Не удалось отправить письмо с кодом.')
}

/** What sso answers to the code. */
export function codeOutcome(response: Response): CodeOutcome {
  if (response.status === 204) return 'accepted'
  if (response.status === 400) return 'wrongCode'
  if (response.status === 429) return 'tooManyAttempts'
  throw new Error('Не удалось проверить код.')
}
