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

/** The steps a guest goes through in the account dialog. The form keeps what they typed. */
export class AccountSteps {
  step: AccountStep = 'signIn'
  /** When sso sends the next code, in milliseconds since the epoch. */
  resendAt = 0
  /** Why the last action of this step failed. */
  problem: { field: 'email' | 'code' | 'form'; text: string } | null = null

  constructor() {
    makeObservable(this, { step: observable, resendAt: observable, problem: observableRef })
  }

  show(step: AccountStep) {
    runInAction(() => {
      this.step = step
      this.problem = null
    })
  }

  forgetProblem() {
    runInAction(() => {
      this.problem = null
    })
  }

  private fail(field: 'email' | 'code' | 'form', text: string) {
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

  /** Sends one more code for the step that waits for it. */
  async resend(email: string) {
    const request = this.step === 'resetCode' ? requestPasswordReset : resendConfirmationCode
    this.forgetProblem()
    const outcome = await this.ask(() => request(email))
    if (outcome?.status === 'sent') this.waitForNext(minute)
    else if (outcome?.status === 'wait') this.waitForNext(outcome.seconds)
    else if (outcome) this.fail('form', notSent)
  }

  private async requestFirstCode(request: () => Promise<CodeRequestOutcome>, next: AccountStep) {
    this.forgetProblem()
    const outcome = await this.ask(request)
    if (!outcome) return
    if (outcome.status === 'invalidEmail') {
      this.fail('email', 'Проверьте email.')
    } else if (outcome.status === 'sent' || outcome.seconds <= minute) {
      // The code of the last minute is still good: it comes with whatever password is entered now.
      this.show(next)
      this.waitForNext(outcome.status === 'sent' ? minute : outcome.seconds)
    } else {
      const minutes = Math.ceil(outcome.seconds / minute)
      this.fail('form', `Слишком много запросов. Повторите через ${minutes} мин.`)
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

  /** Whether sso accepted the code, so that the password signs in now. */
  async redeem(entry: CodeEntry) {
    const redeem = this.step === 'resetCode' ? resetPassword : confirmEmail
    this.forgetProblem()
    try {
      const outcome = await redeem(entry)
      if (outcome === 'accepted') return true
      this.fail(
        'code',
        outcome === 'wrongCode'
          ? 'Неверный или истёкший код'
          : 'Слишком много попыток — запросите новый код',
      )
    } catch {
      this.fail('form', 'Не удалось проверить код. Повторите попытку.')
    }
    return false
  }
}
