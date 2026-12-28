import type { Credentials } from '@steady/native-session'
import { Command } from '@steady/stores'
import { signOutWarning, switchesAccount } from '@steady/task-sync/delivery-note'
import { makeObservable, observable, observableRef, runInAction } from 'mobx'
import type { UseFormReturn } from 'react-hook-form'
import { announce } from '@/shared/lib/announcement'
import { accountStore as store } from './account-store'
import { PasswordReset } from './password-reset'

/** What the steps of the account screen share. It lives only while the screen is open. */
export type AccountInput = { email: string; password: string; code: string }

export const earlierPasswordNote = 'Действует пароль, введённый в первый раз.'

/**
 * While confirming: the account that is left, null for the guest, what leaving it loses or leaves behind,
 * and how it is left: by signing out, or by signing in to another account.
 */
type Warning =
  | { owner: string; notes: string[]; leaveBy: 'signOut' }
  | { owner: string | null; notes: string[]; leaveBy: 'signIn'; credentials: Credentials }

type AccountPageProps = {
  form: Pick<UseFormReturn<AccountInput>, 'getValues' | 'resetField' | 'clearErrors'>
  close: () => void
  /** Saves what is typed on other screens; tells what leaving would lose, null for nothing. */
  saveInput: () => Promise<string | null>
  /** Task changes of the account that leaving it would leave unsent on the device. */
  unsentChanges: (owner: string) => Promise<number>
}

/** The sign-in, a new password and the sign-out, as the page of the account has them. */
export class AccountPage {
  warning: Warning | null = null
  /** The user has signed in with an earlier password than the one typed last. */
  isEarlierPassword = false
  readonly reset = new PasswordReset()
  /**
   * What leaving the account, or the guest with null, tells first; an unknown count of the unsent changes of
   * an account warns too.
   */
  private readonly check: Command<{ id: string; email: string } | null, string[]>
  private readonly props: AccountPageProps

  constructor(props: AccountPageProps) {
    this.props = props
    const { saveInput, unsentChanges } = props
    this.check = new Command(async (account) => {
      const notes = [await saveInput()]
      if (account) {
        const unsent = await unsentChanges(account.id).catch(() => null)
        notes.push(signOutWarning(unsent, account.email))
      }
      return notes.filter((note) => note !== null)
    })
    makeObservable(this, { warning: observableRef, isEarlierPassword: observable })
  }

  /** Whether the user waits for an answer before leaving. */
  get isChecking() {
    return this.check.isRunning
  }

  readonly requestSignOut = async () => {
    const leaving = store.account ?? store.lapsed
    if (!leaving) return
    const checked = await this.check.run(leaving)
    if (!checked) return
    const notes = checked.result
    if (notes.length > 0) this.warn({ owner: leaving.id, notes, leaveBy: 'signOut' })
    else await this.signOut()
  }
  readonly signOut = async () => {
    await store.signOut()
    if (!store.account && !store.lapsed) this.props.close()
  }

  /** Signing in leaves the guest or, to another account, the one of a closed session. */
  readonly requestSignIn = async (credentials: Credentials) => {
    const { lapsed } = store
    if (this.isChecking) return
    if (!lapsed || switchesAccount(lapsed.email, credentials.email)) {
      const checked = await this.check.run(lapsed)
      if (!checked) return
      const notes = checked.result
      if (notes.length > 0)
        return this.warn({ owner: lapsed?.id ?? null, notes, leaveBy: 'signIn', credentials })
    }
    await this.signIn(credentials)
  }
  readonly signIn = async (credentials: Credentials): Promise<void> => {
    const { form, close } = this.props
    const { reset } = this
    const signedIn = await store.signIn(credentials)
    this.warn(null)
    if (signedIn) {
      // An answer that was lost left the account with another password than the one typed last.
      if (reset.step === null || credentials.password === form.getValues('password')) return close()
      runInAction(() => (this.isEarlierPassword = true))
      announce(earlierPasswordNote)
      reset.end()
    } else if (reset.step !== null) {
      const next = this.leaveReset(store.refused)
      if (next !== null) await this.signIn({ ...credentials, password: next })
    }
  }
  /** An accepted code is spent: its password waits in the form for «Войти». */
  private leaveReset(refused: boolean) {
    const { reset } = this
    const next = reset.notSignedIn(refused)
    if (reset.step === null) this.props.form.resetField('code')
    else store.dismissSignIn()
    return next
  }

  /** The user stays where they were. */
  readonly stay = () => this.warn(null)
  readonly giveUpSignIn = () => {
    this.warn(null)
    if (this.reset.step !== null) this.leaveReset(false)
  }

  /** «Забыли пароль?» */
  readonly openReset = () => {
    const { form } = this.props
    // The password that did not come to mind is not the new one.
    form.resetField('password')
    form.clearErrors()
    store.dismissSignIn()
    this.reset.open()
  }
  readonly goBack = () => {
    const { reset } = this
    // A code on its way to sso may change the password, so its answer is waited for.
    if (store.busy || this.isChecking || reset.pending === 'redeem') return
    const { form } = this.props
    // The code is entered anew after its email, and the sign-in has a password of its own.
    form.resetField(reset.step === 'code' ? 'code' : 'password')
    form.clearErrors()
    reset.back()
  }

  private warn(warning: Warning | null) {
    runInAction(() => (this.warning = warning))
  }
}
