import { AccountSteps, Command, type AccountStep, type GoogleSignIn } from '@steady/stores'
import { signOutWarning } from '@steady/task-sync/delivery-note'
import { computed, makeObservable, observable, observableRef, runInAction } from 'mobx'
import type { UseFormReturn } from 'react-hook-form'
import {
  confirmEmail,
  register,
  requestPasswordReset,
  resendConfirmationCode,
  resetPassword,
  type CodeEntry,
} from '@/shared/api'
import type { currentAccount } from './current-account'

/** What the steps of the account dialog share. It lives only while the dialog is open. */
export type AccountInput = { email: string; password: string; code: string }

/** The account the dialog signs in to and out of. */
export type LeftAccount = Pick<
  typeof currentAccount,
  | 'state'
  | 'refresh'
  | 'signIn'
  | 'enterGoogle'
  | 'tellOfGoogle'
  | 'signOut'
  | 'signInWarning'
  | 'unsentTaskChanges'
  | 'tellEarlierPassword'
  | 'askSignIn'
>

/** What the person signs in with. */
type Entry =
  | { by: 'password'; password: string }
  /** The account Google leads to; `creates` makes it first, as «Создать аккаунт» asks. */
  | { by: 'google'; email: string; creates: boolean }

/** Leaving an account waits for a consent while its task changes are not sent. */
type Warning =
  | { note: string; leaveBy: 'signOut' }
  /** From a closed session, by signing in to another account. */
  | { note: string; leaveBy: 'signIn'; entry: Entry }

type AccountDialogProps = {
  form: Pick<UseFormReturn<AccountInput>, 'getValues' | 'resetField' | 'reset'>
  /**
   * Whether the user may leave the task space, asked before every sign-in and sign-out: it saves
   * what they entered, or asks them about it. It comes first, as what it saves may wait to be sent.
   */
  mayLeave: () => Promise<boolean>
  account: LeftAccount
  google: GoogleSignIn
}

/** The sign-in, the registration, a new password and the sign-out, as the dialog of the account has them. */
export class AccountDialog {
  isOpen = false
  warning: Warning | null = null
  readonly steps = new AccountSteps({
    ...{ register, resendConfirmationCode, confirmEmail },
    ...{ requestPasswordReset, resetPassword },
  })
  readonly login: Command<
    Entry,
    Awaited<ReturnType<LeftAccount['signIn']>> | 'notCreated' | 'notEntered'
  >
  /** Requests of a registration and a password reset. A step keeps its own failures. */
  readonly codeRequest = new Command((action: () => Promise<void>) => action())
  /** Before a sign-in from a closed session its email and the unsent changes decide whether to warn. */
  readonly checkSwitch: Command<Entry, false | { note: string | null }>
  /** Before the browser too: nobody goes there only to hear that they cannot leave. */
  readonly checkGoogle: Command
  readonly logout: Command
  /** Before a sign-out the count of unsent task changes decides whether to warn first. */
  readonly checkUnsent: Command<void, false | { unsent: number | null }>
  private readonly parts: AccountDialogProps

  constructor(parts: AccountDialogProps) {
    this.parts = parts
    const { form, mayLeave, account, google } = parts
    this.login = new Command(
      async (entry) => {
        google.hold(true)
        if (entry.by === 'password')
          return account.signIn({ email: form.getValues('email'), password: entry.password })
        if (entry.creates && !(await google.createAccount())) return 'notCreated'
        return (await account.enterGoogle()) ? 'signedIn' : 'notEntered'
      },
      {
        onDone: (answer, entry) => {
          google.hold(false)
          if (answer === 'signedIn') return this.entered(entry)
          if (answer === 'notCreated') return this.warn(null)
          if (answer === 'notEntered') return this.leaveGoogle('failed')
          if (this.settleDoubt('refused')) return
          if (answer === 'wrongPassword') return this.backToSignIn()
          // The password stays in the form: the account gets it together with the code.
          this.warn(null)
          form.resetField('code')
          void this.codeRequest.run(() => this.steps.confirmBeforeSignIn(form.getValues('email')))
        },
        onFailed: ({ by }) => {
          google.hold(false)
          if (by === 'google') return this.leaveGoogle('failed')
          if (!this.settleDoubt('failed')) this.backToSignIn()
        },
      },
    )
    this.checkSwitch = new Command(
      async (entry) =>
        (await mayLeave()) && {
          note: await account.signInWarning(
            entry.by === 'google' ? entry.email : form.getValues('email'),
          ),
        },
      {
        onDone: (left, entry) => {
          if (!left) return this.stayFrom(entry)
          if (left.note) this.warn({ note: left.note, leaveBy: 'signIn', entry })
          else void this.login.run(entry)
        },
        onFailed: (entry) => this.stayFrom(entry),
      },
    )
    this.checkGoogle = new Command(async () => {
      if (await mayLeave()) await google.start()
    })
    this.logout = new Command(() => account.signOut(), { onDone: () => this.changeOpen(false) })
    this.checkUnsent = new Command(
      async () => (await mayLeave()) && { unsent: await account.unsentTaskChanges() },
      {
        onDone: (left) => {
          if (!left) return
          const { state } = account
          const email = 'account' in state ? (state.account?.email ?? null) : null
          const note = signOutWarning(left.unsent, email)
          if (note) this.warn({ note, leaveBy: 'signOut' })
          else void this.logout.run()
        },
      },
    )
    makeObservable(this, {
      ...{ isOpen: observable, warning: observableRef },
      ...{ isSigningIn: computed, isLeaving: computed, isBusy: computed },
    })
  }

  get google() {
    return this.parts.google
  }
  get isSigningIn() {
    return this.login.isRunning || this.checkSwitch.isRunning
  }
  get isLeaving() {
    return this.logout.isRunning || this.checkUnsent.isRunning
  }
  get isBusy() {
    const isAsking = this.codeRequest.isRunning || this.checkGoogle.isRunning
    return this.isSigningIn || this.isLeaving || isAsking || this.google.isBusy
  }

  readonly changeOpen = (isOpen: boolean) => {
    const { account, form } = this.parts
    const { kind } = account.state
    runInAction(() => (this.isOpen = isOpen))
    if (isOpen) {
      if (kind === 'signedIn' || kind === 'signInRequired') void account.refresh()
      return
    }
    this.warn(null)
    account.tellEarlierPassword(false)
    account.askSignIn(false)
    form.reset()
    this.leaveGoogle()
    this.steps.show('signIn')
    for (const command of [this.login, this.checkSwitch, this.logout, this.checkUnsent])
      command.reset()
    this.codeRequest.reset()
    this.checkGoogle.reset()
  }
  readonly showStep = (step: AccountStep) => {
    this.login.reset()
    this.steps.show(step)
  }

  /** Signs in with the email of the form, once nothing keeps the person where they are. */
  readonly signIn = (password: string) => void this.checkSwitch.run({ by: 'password', password })

  /** Opens for the steps of Google that go on, and stays with the sign-in after them. */
  showGoogle() {
    runInAction(() => (this.isOpen = true))
  }

  /** Enters the account Google has led to, in the same way. */
  enterGoogle() {
    // «Создать аккаунт» takes and enters it by itself.
    const opened = this.isSigningIn ? null : this.google.takeOpened()
    if (opened) void this.checkSwitch.run({ by: 'google', email: opened.email, creates: false })
  }
  /** «Создать аккаунт» of the question: what is left behind is asked about before the account is made. */
  readonly createAccount = () =>
    void this.checkSwitch.run({ by: 'google', email: this.google.email, creates: true })
  /** «Войти в существующий»: the Google is linked after the sign-in, also by a new password. */
  readonly chooseExisting = () => {
    this.login.reset()
    this.steps.show('signIn')
    this.google.chooseExisting()
  }
  /** «Назад ко входу», and a sign-in through Google that is not gone on with. */
  readonly leaveGoogle = (why: 'left' | 'failed' = 'left') => {
    const { google } = this
    this.warn(null)
    // Why it did not work is told under its button.
    this.login.reset()
    this.checkSwitch.reset()
    if (why === 'failed') google.notEntered()
    else if (google.isOn) google.cancel()
  }

  /** Sends the code of the step, and signs in once it was accepted; false if the code is to be corrected. */
  async enterCode(entry: CodeEntry) {
    let isAccepted = true
    await this.codeRequest.run(async () => {
      const password = await this.steps.redeem(entry)
      if (password === null) isAccepted = false
      else this.signIn(password)
    })
    return isAccepted
  }
  /** Asks for one more code, or signs in if the last one may have been accepted. */
  resendCode() {
    const password = this.steps.signsInBeforeResend()
    if (password === null) this.sendCode()
    else this.signIn(password)
  }

  /** The user agrees to leave the account with what is not sent. */
  readonly leave = () => {
    const { warning } = this
    return warning?.leaveBy === 'signIn' ? this.login.run(warning.entry) : this.logout.run()
  }
  /** The user stays in the account, or at the sign-in. */
  readonly stay = () => {
    const { warning } = this
    if (warning?.leaveBy === 'signOut') return this.warn(null)
    this.stayFrom(warning?.entry)
  }
  private stayFrom(entry?: Entry) {
    // The question is still there; an account that was opened already is not entered.
    if (entry?.by === 'google') return entry.creates ? this.warn(null) : this.leaveGoogle()
    // An accepted code works once, so a sign-in that did not follow it starts over from here. The password is
    // still good when the user only stayed.
    if (this.settleDoubt('failed')) return
    this.warn(null)
    this.parts.form.resetField('code')
    if (this.steps.step !== 'signIn') this.steps.showSignInAfterCode()
  }

  private entered(entry: Entry) {
    const { account, form, google } = this.parts
    const isByPassword = entry.by === 'password'
    const isEarlier = isByPassword && entry.password !== form.getValues('password')
    const email = isByPassword ? form.getValues('email').trim() : entry.email
    void account.tellOfGoogle(google.noticeAfter(email))
    google.end()
    this.changeOpen(false)
    account.tellEarlierPassword(isEarlier)
  }
  private backToSignIn() {
    this.parts.form.resetField('password')
    this.stay()
  }
  private sendCode() {
    void this.codeRequest.run(() => this.steps.resend(this.parts.form.getValues('email')))
  }
  /** Whether the step with the code goes on after a sign-in that was only to tell of the code. */
  private settleDoubt(answer: 'refused' | 'failed') {
    const next = this.steps.settleDoubt(answer, () => this.sendCode())
    if (next === false) return false
    this.warn(null)
    // What this sign-in met is not about the one the user asks for later.
    this.login.reset()
    this.checkSwitch.reset()
    if (next !== true) void this.login.run({ by: 'password', password: next })
    return true
  }
  private warn(warning: Warning | null) {
    runInAction(() => (this.warning = warning))
  }
}
