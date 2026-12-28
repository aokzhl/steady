import { Command } from '@steady/stores'
import { makeAutoObservable, runInAction } from 'mobx'
import type { CodeEntry, CodeOutcome } from '../api/session-api'
import { sessionClient } from '../api/session-client'

type Problem = { field: 'email' | 'code' | 'form'; text: string }

const minute = 60
const notSent = 'Не удалось отправить письмо с кодом. Повторите попытку.'
/** What a wait of more than a minute says: nobody watches a clock for that long. */
export function limitNote(seconds: number) {
  return `Слишком много запросов. Повторите через ${Math.ceil(seconds / minute)} мин.`
}
const notChecked = 'Не удалось проверить код. Повторите попытку.'
const refusals: Record<Exclude<CodeOutcome, 'accepted'>, string> = {
  wrongCode: 'Неверный или истёкший код',
  tooManyAttempts: 'Слишком много попыток — запросите новый код',
}

/**
 * «Восстановление пароля» of an open account screen: the email, then the code with the new
 * password. The form keeps what the user types; all of it lives in memory and goes with the screen.
 */
export class PasswordReset {
  /** Null while the sign-in is shown. */
  step: 'email' | 'code' | null = null
  /** The email whose code the user enters. */
  email = ''
  /** How many codes sso has sent to it here; none for one the user has from before. */
  sent = 0
  /** When sso sends the next code, in milliseconds since the epoch. */
  resendAt = 0
  /** Why the last action of this step failed. */
  problem: Problem | null = null
  /** sso took the new password, but signing in with it has not followed. */
  changed = false
  /** The answer to a request that the user did not wait for belongs to an earlier visit. */
  private visit = 0
  /** The passwords sent with a code whose answers were lost: sso may have taken one of them. */
  private unanswered: string[] = []
  /** Whether the sign-in under way tries the first of them after sso refused the code. */
  private doubt = false

  private readonly request = new Command((email: string) =>
    sessionClient.requestPasswordReset(email),
  )
  private readonly redemption = new Command((entry: CodeEntry) =>
    sessionClient.resetPassword(entry),
  )

  constructor() {
    makeAutoObservable<this, 'request' | 'redemption'>(this, { request: false, redemption: false })
  }

  /** What this step waits for. */
  get pending() {
    if (this.request.isRunning) return 'request'
    return this.redemption.isRunning ? 'redeem' : null
  }

  private show(step: 'email' | 'code' | null) {
    this.visit++
    this.step = step
    this.request.reset()
    this.redemption.reset()
    this.doubt = false
    this.forgetProblem()
  }

  open() {
    this.changed = false
    this.show('email')
  }

  back() {
    this.show(this.step === 'code' ? 'email' : null)
  }

  /**
   * «У меня есть код»: a new request would end the code of a letter the user already has, as when
   * the system closed the app meanwhile, and past the hourly limit there is no new one.
   */
  enterCode(email: string) {
    this.become(email)
    this.show('code')
  }

  /** Signed in: the screen goes on with the account. */
  end() {
    this.show(null)
  }

  forgetProblem() {
    this.problem = null
  }

  private become(email: string) {
    if (email === this.email) return
    this.email = email
    this.sent = 0
    this.resendAt = 0
    this.unanswered = []
  }

  /** The answer, null for none: also if the user has left the step meanwhile. */
  private async ask<Input, Answer>(
    command: Command<Input, Answer>,
    input: Input,
    failure: string,
  ): Promise<Answer | null> {
    const { visit } = this
    this.forgetProblem()
    const answer = await command.run(input)
    if (visit !== this.visit) return null
    if (!answer) runInAction(() => (this.problem = { field: 'form', text: failure }))
    return answer?.result ?? null
  }

  /**
   * Asks for the first code from the step with the email, and for one more from the next step.
   * Whether sso has sent a new one.
   */
  async requestCode(email: string) {
    if (this.pending) return false
    const first = this.step === 'email'
    // The user only went back to look at the email.
    const left = this.resendAt - Date.now()
    if (first && email === this.email && left > 0 && left <= minute * 1000) {
      this.show('code')
      return false
    }
    const outcome = await this.ask(this.request, email, notSent)
    if (!outcome) return false
    return runInAction(() => {
      if (outcome.status === 'invalidEmail') {
        this.problem = first
          ? { field: 'email', text: 'Проверьте email.' }
          : { field: 'form', text: notSent }
        return false
      }
      this.become(email)
      const seconds = outcome.status === 'sent' ? minute : outcome.seconds
      this.resendAt = Date.now() + seconds * 1000
      if (first && seconds > minute) {
        this.problem = { field: 'form', text: limitNote(seconds) }
        return false
      }
      // Within a minute of the last request its code is still good.
      if (first) this.show('code')
      if (outcome.status !== 'sent') return false
      this.sent++
      this.unanswered = []
      return true
    })
  }

  /** The password to sign in with, if sso accepted the code or may have done so before. */
  async redeem({ code, password }: Omit<CodeEntry, 'email'>) {
    if (this.pending) return null
    const entry = { email: this.email, code, password }
    const outcome = await this.ask(this.redemption, entry, notChecked)
    return runInAction(() => {
      if (!outcome) {
        if (!this.unanswered.includes(password)) this.unanswered.push(password)
        return null
      }
      if (outcome === 'accepted') {
        this.changed = true
        return password
      }
      const [earlier] = this.unanswered
      if (outcome === 'wrongCode' && earlier !== undefined) {
        this.doubt = true
        return earlier
      }
      this.problem = { field: 'code', text: refusals[outcome] }
      return null
    })
  }

  /**
   * The sign-in after `redeem` failed or was given up; `refused` when sso refused the password.
   * Another password whose answer was lost is to be tried next.
   */
  notSignedIn(refused: boolean) {
    // An accepted code does not work again, so the user signs in from here.
    if (!this.doubt) {
      this.show(null)
      return null
    }
    if (refused) this.unanswered.shift()
    const [next] = this.unanswered
    if (refused && next !== undefined) return next
    this.doubt = false
    this.problem = refused
      ? { field: 'code', text: refusals.wrongCode }
      : { field: 'form', text: notChecked }
    return null
  }
}
