import type {
  CodeAnswer,
  ProviderAnswer,
  ProviderFailure,
  ProviderProblem,
  ProviderPurpose,
} from '@steady/native-session/provider'
import { computed, makeObservable, observable, observableRef, runInAction } from 'mobx'
import { Command } from '../command.ts'
import { LetterCode } from './letter-code.ts'
import { linkedNotice, notLinkedNotice, signInProblems } from './sign-in-texts.ts'

/** The sign-in through Google as the app carries it out; see `createProviderSignIn`. */
export type GoogleSignInApi = {
  start(purpose: ProviderPurpose): Promise<ProviderFailure | null>
  cancel(): Promise<void>
  sendEmailCode(): Promise<CodeAnswer>
  confirmEmail(code: string): Promise<ProviderAnswer>
  createAccount(): Promise<ProviderAnswer>
  linkPending(): Promise<ProviderAnswer>
}

/**
 * `waiting` for the browser, `emailCode` for the code from the letter, `accountMissing` asks whether to create an
 * account, `existing` is «Войти в существующий».
 */
export type GoogleStep = 'waiting' | 'emailCode' | 'accountMissing' | 'existing'

/** These leave the sign-in where it is: the same step can be tried again. */
const goesOn: ReadonlySet<ProviderProblem> = new Set<ProviderProblem>([
  ...(['offline', 'failed', 'wrong_code', 'too_many_codes'] as const),
  ...(['too_many_attempts', 'mail_unavailable'] as const),
])

type OpenedAccount = { email: string; linked: boolean }

/** «Продолжить с Google»: the steps between the button and the account. */
export class GoogleSignIn {
  /** Null while the person has not begun, or is back at the sign-in. */
  step: GoogleStep | null = null
  /** Of the chosen Google. */
  email = ''
  /** Under the button, or in the question about an account. */
  problem: string | null = null
  /**
   * The account Google leads to. The device is not in it yet: whoever shows the steps takes it with `takeOpened`,
   * asks what leaving the present one takes, then enters it, or cancels.
   */
  opened: OpenedAccount | null = null
  /** The same once it was taken: nobody enters it twice. */
  entering: OpenedAccount | null = null
  /**
   * The device is on its way into an account, by Google or by the password of `existing`. Its space changes
   * meanwhile, and a dialog that is drawn anew must not take the steps over.
   */
  isHeld = false
  readonly code = new LetterCode(signInProblems)
  private readonly api: GoogleSignInApi
  private readonly starting: Command<void, ProviderFailure | null>
  private readonly request: Command<() => Promise<void>>
  /** What is asked for before a cancel says nothing after it. */
  private visit = 0

  constructor(api: GoogleSignInApi) {
    this.api = api
    this.starting = new Command(() => api.start('signIn'))
    this.request = new Command((send) => send())
    makeObservable(this, {
      ...{ step: observable, email: observable, problem: observable },
      ...{ opened: observableRef, entering: observableRef, isHeld: observable },
      ...{ isBusy: computed, isOn: computed },
    })
  }

  /** While a request of a step is on its way. The browser is no such wait: it can be cancelled. */
  get isBusy() {
    return this.starting.isRunning || this.request.isRunning
  }

  /** Whether there is a step to show, something to tell or an account to enter. */
  get isOn() {
    const isEntering = this.opened !== null || this.entering !== null
    return this.step !== null || this.problem !== null || isEntering || this.isBusy
  }

  hold(isHeld: boolean) {
    runInAction(() => (this.isHeld = isHeld))
  }

  takeOpened() {
    const { opened } = this
    if (opened)
      runInAction(() => {
        this.opened = null
        this.entering = opened
      })
    return opened
  }

  /** Opens the browser. */
  async start() {
    if (this.isBusy) return
    const visit = ++this.visit
    runInAction(() => {
      this.problem = null
      this.opened = null
      this.entering = null
    })
    const done = await this.starting.run()
    if (visit !== this.visit) return
    const failure = done ? done.result : ({ step: 'failed', reason: 'failed' } as const)
    if (failure) this.fail(failure.reason)
    else runInAction(() => (this.step = 'waiting'))
  }

  /** «Отмена», a closed dialog, or staying in the account there is. It leaves no error. */
  cancel() {
    this.end()
    // Nothing of it is of use without the steps, and the next start forgets it too.
    void this.api.cancel().catch(() => {})
  }

  /** The person is in an account now: the steps are over, and nothing is given up. */
  end() {
    this.visit++
    this.starting.reset()
    this.request.reset()
    this.code.reset()
    runInAction(() => {
      this.step = null
      this.email = ''
      this.problem = null
      this.opened = null
      this.entering = null
    })
  }

  /** The person goes on with something else. */
  forgetProblem() {
    runInAction(() => (this.problem = null))
  }

  /** The account was opened, and the device could not enter it. */
  notEntered() {
    this.cancel()
    runInAction(() => (this.problem = signInProblems.failed))
  }

  /** What the browser has brought, also to an app that was closed meanwhile. */
  take(answer: ProviderAnswer) {
    this.visit++
    this.starting.reset()
    this.settle(answer)
  }

  private settle(answer: ProviderAnswer) {
    runInAction(() => {
      this.problem = null
      switch (answer.step) {
        case 'opened':
          this.opened = { email: answer.email, linked: answer.linked }
          return
        case 'accountMissing':
          this.step = 'accountMissing'
          this.email = answer.email
          return
        case 'emailCode':
          this.step = 'emailCode'
          this.email = answer.email
          this.code.reset()
          void this.sendCode()
          return
        case 'failed':
          return this.fail(answer.reason)
        case 'linked':
          // It is of «Способы входа».
          this.step = null
      }
    })
  }

  private fail(reason: ProviderProblem) {
    if (goesOn.has(reason) && this.step === 'emailCode') return this.code.fail(reason)
    runInAction(() => {
      this.problem = signInProblems[reason]
      if (!goesOn.has(reason) || this.step === 'waiting') this.step = null
    })
  }

  /** Runs a request of a step; what it brings after a cancel is not heard. */
  private async ask<T>(send: () => Promise<T>, settle: (answer: T) => void) {
    if (this.request.isRunning) return
    const { visit } = this
    const done = await this.request.run(async () => {
      const answer = await send()
      if (visit === this.visit) settle(answer)
    })
    if (!done && visit === this.visit) this.fail('failed')
  }

  /** The first letter goes by itself, the next ones are asked for. */
  sendCode() {
    this.code.asks()
    return this.ask(
      () => this.api.sendEmailCode(),
      (answer) => {
        if (answer.step === 'failed') this.fail(answer.reason)
        else this.code.answered(answer)
      },
    )
  }
  enterCode(code: string) {
    this.code.forgetProblem()
    return this.ask(
      () => this.api.confirmEmail(code),
      (answer) => this.settle(answer),
    )
  }

  /** «Создать аккаунт»: the new account, to be entered at once. */
  async createAccount() {
    runInAction(() => (this.problem = null))
    await this.ask(
      () => this.api.createAccount(),
      (answer) => this.settle(answer),
    )
    return this.takeOpened()
  }
  chooseExisting() {
    runInAction(() => {
      this.step = 'existing'
      this.problem = null
    })
  }
  /** «Назад» from the sign-in to an account there is. */
  backToQuestion() {
    runInAction(() => (this.step = 'accountMissing'))
  }

  /** What to tell in the account of `email`, entered through Google or by a password at `existing`. */
  async noticeAfter(email: string): Promise<string | null> {
    const { entering, step } = this
    if (entering) return entering.linked ? linkedNotice(entering.email) : null
    if (step !== 'existing') return null
    const answer = await this.api
      .linkPending()
      .catch((): ProviderFailure => ({ step: 'failed', reason: 'failed' }))
    return answer.step === 'failed' ? notLinkedNotice(answer.reason) : linkedNotice(email)
  }
}
