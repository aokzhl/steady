import type {
  CodeAnswer,
  ProviderAnswer,
  ProviderFailure,
  ProviderPurpose,
  SignInMethods,
} from '@steady/native-session/provider'
import { computed, makeObservable, observable, observableRef, runInAction } from 'mobx'
import { Command } from '../command.ts'
import { LetterCode } from './letter-code.ts'
import {
  linkProblems,
  passwordProblems,
  readProblems,
  unlinkProblems,
  type ProblemTexts,
} from './sign-in-texts.ts'

type Done = { step: 'done' } | ProviderFailure

/** The ways into the account as the app carries them out; see `createProviderSignIn`. */
export type SignInMethodsApi = {
  readMethods(): Promise<({ step: 'read' } & SignInMethods) | ProviderFailure>
  start(purpose: ProviderPurpose): Promise<ProviderFailure | null>
  cancel(): Promise<void>
  unlink(): Promise<Done>
  requestPasswordCode(email: string): Promise<CodeAnswer>
  setPassword(entry: { email: string; code: string; password: string }): Promise<Done>
  /** sso has closed the session of this device: the account waits for a new sign-in. */
  onSessionEnded(): void
}

const failed: ProviderFailure = { step: 'failed', reason: 'failed' }
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** «Способы входа» of the settings. They are read while the settings are open, and nothing of them is kept. */
export class SignInMethodsStore {
  /** Null until they are read. */
  methods: SignInMethods | null = null
  /** Why the last action came to nothing. */
  problem: string | null = null
  /** Whether they could not be read, so that «Повторить» has something to do. */
  isUnread = false
  /** The browser is open to link Google. */
  isWaiting = false
  /** The step with the code from the letter and the new password is open. */
  isSettingPassword = false
  readonly code = new LetterCode(passwordProblems)
  private readonly api: SignInMethodsApi
  private readonly request = new Command((send: () => Promise<void>) => send())
  /** The browser is about to open. */
  private isStarting = false
  /** What was asked for before the settings closed says nothing after. */
  private visit = 0

  constructor(api: SignInMethodsApi) {
    this.api = api
    makeObservable(this, {
      ...{ methods: observableRef, problem: observable, isUnread: observable },
      ...{ isWaiting: observable, isSettingPassword: observable },
      ...{ isBusy: computed, isLastGoogle: computed, comesBack: computed },
    })
  }

  get isBusy() {
    return this.request.isRunning
  }
  /** Google is the last way in, so it stays. */
  get isLastGoogle() {
    return !!this.methods?.google && !this.methods.password
  }
  /** An unlinked Google with the email of the account is linked again by the next sign-in through it. */
  get comesBack() {
    const { methods } = this
    return !!methods?.google?.email && same(methods.google.email, methods.email)
  }

  /** Reads them; the returned function forgets them and gives up what waits for the browser. */
  open() {
    void this.read()
    return () => this.close()
  }
  private close() {
    this.visit++
    this.request.reset()
    this.code.reset()
    if (this.isWaiting || this.isStarting) void this.api.cancel().catch(() => {})
    this.isStarting = false
    runInAction(() => {
      this.methods = null
      this.problem = null
      this.isUnread = false
      this.isWaiting = false
      this.isSettingPassword = false
    })
  }

  /** Runs a request; what it brings once the settings are closed is not heard. */
  private async ask(send: (isCurrent: () => boolean) => Promise<void>, keepsProblem = false) {
    if (this.isBusy) return
    const { visit } = this
    if (!keepsProblem) runInAction(() => (this.problem = null))
    await this.request.run(() => send(() => visit === this.visit))
  }
  private tell({ reason }: ProviderFailure, texts: ProblemTexts) {
    runInAction(() => (this.problem = texts[reason]))
    if (reason === 'session_ended') this.api.onSessionEnded()
  }

  /** What sso has is what is shown. What is told of a link stays told. */
  read() {
    return this.ask((isCurrent) => this.reread(isCurrent), !this.isUnread)
  }
  private async reread(isCurrent: () => boolean) {
    const answer = await this.api.readMethods().catch(() => failed)
    if (!isCurrent()) return
    runInAction(() => {
      this.isUnread = answer.step === 'failed'
      if (answer.step === 'read') {
        const { email, google, password } = answer
        this.methods = { email, google, password }
      }
    })
    if (answer.step === 'failed') this.tell(answer, readProblems)
  }

  /** «Привязать» opens the browser; `take` hears what comes of it. */
  link() {
    return this.ask(async (isCurrent) => {
      this.isStarting = true
      const failure = await this.api.start('link').catch(() => failed)
      if (!isCurrent()) return
      this.isStarting = false
      if (failure) this.tell(failure, linkProblems)
      else runInAction(() => (this.isWaiting = true))
    })
  }
  async cancelLink() {
    runInAction(() => (this.isWaiting = false))
    await this.api.cancel().catch(() => {})
    // The browser may have come back at the same moment.
    await this.read()
  }
  /** What the browser has brought. */
  async take(answer: ProviderAnswer) {
    this.visit++
    this.request.reset()
    this.isStarting = false
    runInAction(() => {
      this.isWaiting = false
      this.problem = null
    })
    await this.read()
    if (answer.step === 'failed') this.tell(answer, linkProblems)
  }

  /** «Отвязать»: every other device leaves the account. */
  unlink() {
    return this.ask(async (isCurrent) => {
      const answer = await this.api.unlink().catch(() => failed)
      if (!isCurrent()) return
      // The answer may be lost and Google unlinked all the same.
      if (answer.step === 'done') runInAction(() => this.without())
      if (answer.step === 'done' || answer.reason !== 'session_ended') await this.reread(isCurrent)
      if (!isCurrent() || answer.step === 'done') return
      if (this.isUnread || this.methods?.google) this.tell(answer, unlinkProblems)
    })
  }
  private without() {
    if (this.methods) this.methods = { ...this.methods, google: null }
  }

  /** «Задать…» and «Сменить…»: the letter goes, and its step opens. */
  startPassword() {
    const email = this.methods?.email
    if (email === undefined) return Promise.resolve()
    this.code.reset()
    return this.ask(async (isCurrent) => {
      const answer = await this.api.requestPasswordCode(email).catch(() => failed)
      if (!isCurrent()) return
      if (answer.step === 'failed') return this.tell(answer, passwordProblems)
      // A code of before may still be good while sso makes wait for the next.
      this.code.answered(answer)
      runInAction(() => (this.isSettingPassword = true))
    })
  }
  resendCode() {
    const email = this.methods?.email
    if (email === undefined) return Promise.resolve()
    this.code.asks()
    return this.ask(async (isCurrent) => {
      const answer = await this.api.requestPasswordCode(email).catch(() => failed)
      if (isCurrent()) this.code.answered(answer)
    })
  }
  closePassword() {
    this.code.reset()
    runInAction(() => (this.isSettingPassword = false))
  }
  /** Sets the password; false if the code is to be corrected. */
  async setPassword(code: string, password: string) {
    const email = this.methods?.email
    if (email === undefined) return false
    this.code.forgetProblem()
    let isSet = false
    await this.ask(async (isCurrent) => {
      const answer = await this.api.setPassword({ email, code, password }).catch(() => failed)
      if (!isCurrent()) return
      if (answer.step === 'done') {
        isSet = true
        this.closePassword()
        return this.reread(isCurrent)
      }
      if (answer.reason !== 'session_ended') return this.code.fail(answer.reason)
      this.closePassword()
      this.tell(answer, passwordProblems)
    })
    return isSet
  }
}
