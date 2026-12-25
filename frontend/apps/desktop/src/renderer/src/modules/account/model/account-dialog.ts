import { Command } from '@steady/stores'
import { signOutWarning } from '@steady/task-sync/delivery-note'
import { computed, makeObservable, observable, observableRef, runInAction } from 'mobx'
import type { UseFormReturn } from 'react-hook-form'
import type { CodeEntry } from '@/shared/api'
import { AccountSteps, type AccountStep } from './account-steps'
import type { currentAccount } from './current-account'

/** What the steps of the account dialog share. It lives only while the dialog is open. */
export type AccountInput = { email: string; password: string; code: string }

/** The account the dialog signs in to and out of. */
export type LeftAccount = Pick<
  typeof currentAccount,
  | 'state'
  | 'refresh'
  | 'signIn'
  | 'signOut'
  | 'signInWarning'
  | 'unsentTaskChanges'
  | 'tellEarlierPassword'
  | 'askSignIn'
>

/** Leaving an account waits for a consent while its task changes are not sent. */
type Warning =
  | { note: string; leaveBy: 'signOut' }
  /** From a closed session, by signing in to another account. */
  | { note: string; leaveBy: 'signIn'; password: string }

type AccountDialogProps = {
  form: Pick<UseFormReturn<AccountInput>, 'getValues' | 'resetField' | 'reset'>
  /**
   * Whether the user may leave the task space, asked before every sign-in and sign-out: it saves
   * what they entered, or asks them about it. It comes first, as what it saves may wait to be sent.
   */
  mayLeave: () => Promise<boolean>
  account: LeftAccount
}

/** The sign-in, the registration, a new password and the sign-out, as the dialog of the account has them. */
export class AccountDialog {
  isOpen = false
  warning: Warning | null = null
  readonly steps = new AccountSteps()
  readonly login: Command<string, Awaited<ReturnType<LeftAccount['signIn']>>>
  /** Requests of a registration and a password reset. A step keeps its own failures. */
  readonly codeRequest = new Command((action: () => Promise<void>) => action())
  /** Before a sign-in from a closed session its email and the unsent changes decide whether to warn. */
  readonly checkSwitch: Command<string, false | { note: string | null }>
  readonly logout: Command
  /** Before a sign-out the count of unsent task changes decides whether to warn first. */
  readonly checkUnsent: Command<void, false | { unsent: number | null }>
  private readonly parts: AccountDialogProps

  constructor(parts: AccountDialogProps) {
    this.parts = parts
    const { form, mayLeave, account } = parts
    this.login = new Command(
      (password) => account.signIn({ email: form.getValues('email'), password }),
      {
        onDone: (answer, password) => {
          if (answer === 'signedIn') {
            const isEarlier = password !== form.getValues('password')
            this.changeOpen(false)
            return account.tellEarlierPassword(isEarlier)
          }
          if (this.settleDoubt('refused')) return
          if (answer === 'wrongPassword') return this.backToSignIn()
          // The password stays in the form: the account gets it together with the code.
          this.warn(null)
          form.resetField('code')
          void this.codeRequest.run(() => this.steps.confirmBeforeSignIn(form.getValues('email')))
        },
        onFailed: () => {
          if (!this.settleDoubt('failed')) this.backToSignIn()
        },
      },
    )
    this.checkSwitch = new Command(
      async () =>
        (await mayLeave()) && { note: await account.signInWarning(form.getValues('email')) },
      {
        onDone: (left, password) => {
          if (!left) return this.stay()
          if (left.note) this.warn({ note: left.note, leaveBy: 'signIn', password })
          else void this.login.run(password)
        },
        onFailed: () => this.stay(),
      },
    )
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

  get isSigningIn() {
    return this.login.isRunning || this.checkSwitch.isRunning
  }
  get isLeaving() {
    return this.logout.isRunning || this.checkUnsent.isRunning
  }
  get isBusy() {
    return this.isSigningIn || this.isLeaving || this.codeRequest.isRunning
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
    this.steps.show('signIn')
    for (const command of [this.login, this.checkSwitch, this.logout, this.checkUnsent])
      command.reset()
    this.codeRequest.reset()
  }
  readonly showStep = (step: AccountStep) => {
    this.login.reset()
    this.steps.show(step)
  }

  /** Sends the code of the step, and signs in once it was accepted; false if the code is to be corrected. */
  async enterCode(entry: CodeEntry) {
    let isAccepted = true
    await this.codeRequest.run(async () => {
      const password = await this.steps.redeem(entry)
      if (password === null) isAccepted = false
      else void this.checkSwitch.run(password)
    })
    return isAccepted
  }
  /** Asks for one more code, or signs in if the last one may have been accepted. */
  resendCode() {
    const password = this.steps.signsInBeforeResend()
    if (password === null) this.sendCode()
    else void this.checkSwitch.run(password)
  }

  /** The user agrees to leave the account with what is not sent. */
  readonly leave = () => {
    const { warning } = this
    return warning?.leaveBy === 'signIn' ? this.login.run(warning.password) : this.logout.run()
  }
  /** The user stays in the account, or at the sign-in. */
  readonly stay = () => {
    if (this.warning?.leaveBy === 'signOut') return this.warn(null)
    // An accepted code works once, so a sign-in that did not follow it starts over from here. The password is
    // still good when the user only stayed.
    if (this.settleDoubt('failed')) return
    this.warn(null)
    this.parts.form.resetField('code')
    if (this.steps.step !== 'signIn') this.steps.showSignInAfterCode()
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
    if (next !== true) void this.login.run(next)
    return true
  }
  private warn(warning: Warning | null) {
    runInAction(() => (this.warning = warning))
  }
}
