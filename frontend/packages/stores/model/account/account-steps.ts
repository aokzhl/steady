import type {
  CodeEntry,
  CodeOutcome,
  CodeRequestOutcome,
  Credentials,
} from '@steady/native-session'
import { makeObservable, observable, observableRef, runInAction } from 'mobx'

/** The requests of a registration and of a new password as the app sends them to sso. */
export type AccountStepsApi = {
  register(credentials: Credentials): Promise<CodeRequestOutcome>
  resendConfirmationCode(email: string): Promise<CodeRequestOutcome>
  confirmEmail(entry: CodeEntry): Promise<CodeOutcome>
  requestPasswordReset(email: string): Promise<CodeRequestOutcome>
  resetPassword(entry: CodeEntry): Promise<CodeOutcome>
}

/** `confirm` waits for the code of a registration, `resetCode` for the code of a new password. */
export type AccountStep = 'signIn' | 'signUp' | 'confirm' | 'reset' | 'resetCode'

const minute = 60
const notSent = 'Не удалось отправить письмо с кодом. Повторите попытку.'
const wrongCode = 'Неверный или истёкший код'

type Problem = { field: 'email' | 'code' | 'form'; text: string }

/** The steps a guest goes through to an account with a password. The form keeps what they typed. */
export class AccountSteps {
  step: AccountStep = 'signIn'
  /** When sso sends the next code, in milliseconds since the epoch. */
  resendAt = 0
  /** Whether sso has confirmed the last request of a letter from this step. */
  sent = false
  /** Too many codes were requested within an hour, so the last of them may still be good. */
  limited = false
  /** What an accepted code has done, for a sign-in that did not follow it. */
  done: string | null = null
  /** Why the last action of this step failed. */
  problem: Problem | null = null
  // The passwords sent with a code whose answers were lost: sso may have taken one of them, and only
  // a sign-in can tell.
  private unanswered: string[] = []
  private doubt: 'code' | 'resend' | null = null
  private readonly api: AccountStepsApi

  constructor(api: AccountStepsApi) {
    this.api = api
    makeObservable(this, {
      step: observable,
      resendAt: observable,
      sent: observable,
      limited: observable,
      done: observable,
      problem: observableRef,
    })
  }

  show(step: AccountStep) {
    this.unanswered = []
    this.doubt = null
    runInAction(() => {
      this.step = step
      this.sent = false
      this.limited = false
      this.done = null
      this.problem = null
    })
  }

  /** Returns to the sign-in after an accepted code, which works once. */
  showSignInAfterCode() {
    const done =
      this.step === 'confirm'
        ? 'Email подтверждён. Войдите в аккаунт.'
        : 'Пароль изменён. Войдите с новым паролем.'
    this.show('signIn')
    runInAction(() => {
      this.done = done
    })
  }

  forgetProblem() {
    runInAction(() => {
      this.problem = null
      this.limited = false
    })
  }

  private fail(field: Problem['field'], text: string) {
    runInAction(() => {
      this.problem = { field, text }
    })
  }

  private waitForNext(seconds: number) {
    runInAction(() => {
      this.resendAt = Date.now() + seconds * 1000
    })
  }

  register(credentials: Credentials) {
    return this.requestFirstCode(() => this.api.register(credentials), 'confirm')
  }

  requestReset(email: string) {
    return this.requestFirstCode(() => this.api.requestPasswordReset(email), 'resetCode')
  }

  /** The password was right at sign-in, but the email still waits for its code. */
  async confirmBeforeSignIn(email: string) {
    this.show('confirm')
    this.waitForNext(0)
    await this.resend(email)
  }

  /** Enters the code of an earlier letter when no new one can be requested. */
  enterLastCode() {
    this.show(this.step === 'signUp' ? 'confirm' : 'resetCode')
  }

  /** Sends one more code for the step that waits for it. */
  async resend(email: string) {
    const { api } = this
    const isReset = this.step === 'resetCode'
    runInAction(() => {
      this.problem = null
      this.sent = false
    })
    const outcome = await this.ask(() =>
      isReset ? api.requestPasswordReset(email) : api.resendConfirmationCode(email),
    )
    if (outcome?.status === 'invalidEmail') this.fail('form', notSent)
    else if (outcome) {
      this.waitForNext(outcome.status === 'sent' ? minute : outcome.seconds)
      runInAction(() => {
        this.sent = outcome.status === 'sent'
      })
    }
  }

  private async requestFirstCode(request: () => Promise<CodeRequestOutcome>, next: AccountStep) {
    runInAction(() => {
      this.problem = null
      this.limited = false
    })
    const outcome = await this.ask(request)
    if (!outcome) return
    if (outcome.status === 'invalidEmail') return this.fail('email', 'Проверьте email.')
    this.waitForNext(outcome.status === 'sent' ? minute : outcome.seconds)
    if (outcome.status === 'sent' || outcome.seconds <= minute) {
      // The code of the last minute is still good: it comes with whatever password is entered now.
      this.show(next)
      runInAction(() => {
        this.sent = outcome.status === 'sent'
      })
    } else {
      this.fail('form', tooManyRequests(outcome.seconds))
      runInAction(() => {
        this.limited = true
      })
    }
  }

  private async ask(request: () => Promise<CodeRequestOutcome>) {
    try {
      return await request()
    } catch {
      this.fail('form', notSent)
      return null
    }
  }

  /**
   * The password to sign in with now, if any: sso accepted the code, or may have done so before. In
   * the second case it is the first one whose answer was lost, and a sign-in that fails goes to
   * `settleDoubt`.
   */
  async redeem(entry: CodeEntry) {
    const { api } = this
    const isReset = this.step === 'resetCode'
    this.forgetProblem()
    try {
      const outcome = await (isReset ? api.resetPassword(entry) : api.confirmEmail(entry))
      if (outcome === 'accepted') return entry.password
      const [earlier] = this.unanswered
      if (outcome === 'wrongCode' && earlier !== undefined) {
        this.doubt = 'code'
        return earlier
      }
      this.fail(
        'code',
        outcome === 'wrongCode' ? wrongCode : 'Слишком много попыток — запросите новый код',
      )
    } catch {
      if (!this.unanswered.includes(entry.password)) this.unanswered.push(entry.password)
      this.fail('form', 'Не удалось проверить код. Повторите попытку.')
    }
    return null
  }

  /**
   * The password to try to sign in with instead of asking for one more code: an email confirmed by
   * a lost answer gets no letter.
   */
  signsInBeforeResend() {
    const [earlier] = this.unanswered
    if (this.step !== 'confirm' || earlier === undefined) return null
    this.doubt = 'resend'
    this.forgetProblem()
    return earlier
  }

  /**
   * Takes a sign-in that did not follow a doubtful code, or that the user gave up. False when there
   * was no doubt. Otherwise the answer is the next password to try, or true: then the step stays and
   * tells of the code, or gets the letter it was asked for.
   */
  settleDoubt(answer: 'refused' | 'failed', resend: () => void) {
    const { doubt } = this
    if (!doubt) return false
    if (answer === 'refused') {
      this.unanswered.shift()
      const [next] = this.unanswered
      if (next !== undefined) return next
    }
    this.doubt = null
    if (answer === 'failed') {
      this.fail('form', 'Не удалось проверить код. Повторите попытку.')
    } else if (doubt === 'code') {
      this.fail('code', wrongCode)
    } else {
      resend()
    }
    return true
  }
}

/** What a wait of more than a minute says: nobody watches a clock for that long. */
export function tooManyRequests(seconds: number) {
  return `Слишком много запросов. Повторите через ${Math.ceil(seconds / minute)} мин.`
}
