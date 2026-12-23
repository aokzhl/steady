import { makeObservable, observable, observableRef, runInAction } from 'mobx'

import {
  confirmEmail,
  register,
  requestPasswordReset,
  resendConfirmationCode,
  resetPassword,
  type CodeEntry,
  type CodeRequestOutcome,
  type Credentials,
} from '@/shared/api'

/** `confirm` waits for the code of a registration, `resetCode` for the code of a new password. */
export type AccountStep = 'signIn' | 'signUp' | 'confirm' | 'reset' | 'resetCode'

const minute = 60
const notSent = 'Не удалось отправить письмо с кодом. Повторите попытку.'
const wrongCode = 'Неверный или истёкший код'

type Problem = { field: 'email' | 'code' | 'form'; text: string }

/** The steps a guest goes through in the account dialog. The form keeps what they typed. */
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
  // The answer to a code was lost, so sso may have accepted it: then only a sign-in can tell.
  private unanswered = false
  private doubt: 'code' | 'resend' | null = null

  constructor() {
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
    this.unanswered = false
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
    const done = this.doubt
      ? null
      : this.step === 'confirm'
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
    return this.requestFirstCode(() => register(credentials), 'confirm')
  }

  requestReset(email: string) {
    return this.requestFirstCode(() => requestPasswordReset(email), 'resetCode')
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
    const request = this.step === 'resetCode' ? requestPasswordReset : resendConfirmationCode
    runInAction(() => {
      this.problem = null
      this.sent = false
    })
    const outcome = await this.ask(() => request(email))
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
   * Whether to sign in with the password of `entry` now: sso accepted the code, or may have done so
   * before. In the second case a refused sign-in goes to `settleDoubt`.
   */
  async redeem(entry: CodeEntry) {
    const redeem = this.step === 'resetCode' ? resetPassword : confirmEmail
    this.forgetProblem()
    try {
      const outcome = await redeem(entry)
      if (outcome === 'accepted') return true
      if (outcome === 'wrongCode' && this.unanswered) {
        this.doubt = 'code'
        return true
      }
      this.fail(
        'code',
        outcome === 'wrongCode' ? wrongCode : 'Слишком много попыток — запросите новый код',
      )
    } catch {
      this.unanswered = true
      this.fail('form', 'Не удалось проверить код. Повторите попытку.')
    }
    return false
  }

  /**
   * Whether to try to sign in instead of asking for one more code: an email confirmed by a lost
   * answer gets no letter.
   */
  signsInBeforeResend() {
    if (this.step !== 'confirm' || !this.unanswered) return false
    this.doubt = 'resend'
    this.forgetProblem()
    return true
  }

  /**
   * Takes a sign-in that did not follow a doubtful code. False when there was no doubt; otherwise
   * the step stays and tells of the code, or gets the letter it was asked for.
   */
  settleDoubt(answer: 'refused' | 'failed', resend: () => void) {
    const { doubt } = this
    this.doubt = null
    if (!doubt) return false
    if (answer === 'failed') {
      this.fail('form', 'Не удалось проверить код. Повторите попытку.')
    } else {
      this.unanswered = false
      if (doubt === 'code') this.fail('code', wrongCode)
      else resend()
    }
    return true
  }
}

export function tooManyRequests(seconds: number) {
  return `Слишком много запросов. Повторите через ${Math.ceil(seconds / minute)} мин.`
}
