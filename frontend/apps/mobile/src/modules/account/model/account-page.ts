import type { CodeEntry, Credentials } from '@steady/native-session'
import { AccountSteps, Command } from '@steady/stores'
import { signOutWarning, switchesAccount } from '@steady/task-sync/delivery-note'
import { computed, makeObservable, observable, observableRef, runInAction } from 'mobx'
import type { UseFormReturn } from 'react-hook-form'
import { announce } from '@/shared/lib/announcement'
import { sessionClient } from '../api/session-client'
import { accountStore as store } from './account-store'
import { enterOpened, googleSignIn as google, signInMethods } from './google-sign-in'
import { PasswordReset } from './password-reset'

/** What the steps of the account screen share. It lives only while the screen is open. */
export type AccountInput = { email: string; password: string; code: string }

export const earlierPasswordNote = 'Действует пароль, введённый в первый раз.'

/** What the person signs in with. */
type Entry =
  | { by: 'password'; credentials: Credentials }
  /** The account Google leads to; `creates` makes it first, as «Создать аккаунт» asks. */
  | { by: 'google'; email: string; creates: boolean }

/**
 * While confirming: the account that is left, null for the guest, what leaving it loses or leaves behind,
 * and how it is left: by signing out, or by signing in to another account.
 */
type Warning =
  | { owner: string; notes: string[]; leaveBy: 'signOut' }
  | { owner: string | null; notes: string[]; leaveBy: 'signIn'; entry: Entry }

type AccountPageProps = {
  form: Pick<UseFormReturn<AccountInput>, 'getValues' | 'resetField' | 'clearErrors'>
  close: () => void
  /** Saves what is typed on other screens; tells what leaving would lose, null for nothing. */
  saveInput: () => Promise<string | null>
  /** Task changes of the account that leaving it would leave unsent on the device. */
  unsentChanges: (owner: string) => Promise<number>
}

/** What the page shows instead of the account or the sign-in. */
export type InnerStep =
  | 'googleWaiting'
  | 'googleCode'
  | 'accountMissing'
  | 'resetEmail'
  | 'resetCode'
  | 'signUp'
  | 'confirm'
  | 'password'

/** The sign-in, the registration, a new password and the sign-out, as the page of the account has them. */
export class AccountPage {
  warning: Warning | null = null
  /** The user has signed in with an earlier password than the one typed last. */
  isEarlierPassword = false
  readonly reset = new PasswordReset()
  /** The registration by email. A new password goes its own way here, see `reset`. */
  readonly steps = new AccountSteps(sessionClient)
  readonly google = google
  /** Requests of the registration. Its step keeps its own failures. */
  readonly codeRequest = new Command((action: () => Promise<void>) => action())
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
    makeObservable(this, {
      ...{ warning: observableRef, isEarlierPassword: observable },
      ...{ isBusy: computed, inner: computed },
    })
  }

  /** Whether the user waits for an answer before leaving. */
  get isChecking() {
    return this.check.isRunning
  }
  /** The device is on its way into an account. */
  get isEntering() {
    return store.busy || this.isChecking
  }
  /** While something is on its way, no other is begun. A step of `reset` tells of its own requests. */
  get isBusy() {
    return this.isEntering || this.codeRequest.isRunning || google.isBusy
  }

  /** «Войти в существующий»: the sign-in by a password that links the chosen Google. */
  get isExisting() {
    return google.step === 'existing'
  }
  /** The step that is open; null at the sign-in, also the one of `isExisting`, and at the account. */
  get inner(): InnerStep | null {
    if (store.account) return signInMethods.isSettingPassword ? 'password' : null
    const isComing = google.opened !== null || google.entering !== null
    // The return may have started the app anew: then no step has led to the account it opens.
    if (google.step === 'waiting' || (google.step === null && isComing)) return 'googleWaiting'
    if (google.step === 'emailCode') return 'googleCode'
    if (google.step === 'accountMissing') return 'accountMissing'
    if (this.reset.step !== null) return this.reset.step === 'email' ? 'resetEmail' : 'resetCode'
    const { step } = this.steps
    return step === 'signUp' || step === 'confirm' ? step : null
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

  readonly requestSignIn = (credentials: Credentials) =>
    this.request({ by: 'password', credentials })
  /** Signing in leaves the guest or, to another account, the one of a closed session. */
  private async request(entry: Entry) {
    const { lapsed } = store
    if (this.isEntering) return
    const email = entry.by === 'google' ? entry.email : entry.credentials.email
    if (!lapsed || switchesAccount(lapsed.email, email)) {
      const checked = await this.check.run(lapsed)
      if (!checked) return this.stayFrom(entry, 'failed')
      const notes = checked.result
      if (notes.length > 0)
        return this.warn({ owner: lapsed?.id ?? null, notes, leaveBy: 'signIn', entry })
    }
    await this.signIn(entry)
  }
  /** Signs in, also with what was warned about. */
  readonly signIn = (entry: Entry): Promise<void> =>
    entry.by === 'google' ? this.signInByGoogle(entry) : this.signInByPassword(entry.credentials)

  private async signInByGoogle({ email, creates }: Extract<Entry, { by: 'google' }>) {
    let isCreated = true
    const isEntered = await store.enterGoogle(async () => {
      if (creates) isCreated = (await google.createAccount()) !== null
      return isCreated ? enterOpened() : null
    })
    this.warn(null)
    if (isEntered) this.entered(email)
    // The question tells why there is no account.
    else if (isCreated) google.notEntered()
  }
  private async signInByPassword(credentials: Credentials): Promise<void> {
    const { form } = this.props
    const { reset, steps } = this
    const signedIn = await store.signIn(credentials)
    this.warn(null)
    if (signedIn) {
      const byCode = reset.step !== null || steps.step === 'confirm'
      this.entered(
        credentials.email,
        // An answer that was lost left the account with another password than the one typed last.
        byCode && credentials.password !== form.getValues('password'),
      )
    } else if (reset.step !== null) {
      const next = this.leaveReset(store.refused)
      if (next !== null) await this.signInByPassword({ ...credentials, password: next })
    } else if (!(await this.settleDoubt(store.refused ? 'refused' : 'failed', credentials))) {
      if (store.isUnconfirmed) this.confirm(credentials.email)
      else this.leaveConfirm()
    }
  }
  private entered(email: string, isEarlierPassword = false) {
    void store.tellOfGoogle(google.noticeAfter(email))
    google.end()
    if (!isEarlierPassword) return this.props.close()
    runInAction(() => (this.isEarlierPassword = true))
    announce(earlierPasswordNote)
    this.reset.end()
    this.steps.show('signIn')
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
    const { warning } = this
    if (warning?.leaveBy === 'signIn') void this.stayFrom(warning.entry, 'left')
  }
  private async stayFrom(entry: Entry, why: 'left' | 'failed') {
    this.warn(null)
    if (entry.by === 'google') {
      // The question is still there; an account that was opened already is not entered.
      if (entry.creates) return
      this.props.form.resetField('code')
      return why === 'left' ? google.cancel() : google.notEntered()
    }
    if (this.reset.step !== null) this.leaveReset(false)
    else if (!(await this.settleDoubt('failed', entry.credentials))) this.leaveConfirm()
  }

  /** «Продолжить с Google» */
  readonly startGoogle = async () => {
    if (this.isBusy) return
    store.dismissSignIn()
    this.props.form.clearErrors()
    await google.start()
  }
  /** Enters the account Google has led to, in the same way as by a password. */
  readonly enterGoogle = () => {
    // «Создать аккаунт» takes and enters it by itself.
    if (this.isEntering) return
    // They have signed in otherwise meanwhile.
    if (store.account) return google.cancel()
    const opened = google.takeOpened()
    if (opened) void this.request({ by: 'google', email: opened.email, creates: false })
  }
  /** «Создать аккаунт» of the question: what is left behind is asked about before the account is made. */
  readonly createAccount = () => {
    if (!this.isBusy) void this.request({ by: 'google', email: google.email, creates: true })
  }
  /** «Войти в существующий»: the Google is linked after the sign-in, also by a new password. */
  readonly chooseExisting = () => {
    store.dismissSignIn()
    this.steps.show('signIn')
    google.chooseExisting()
  }
  /** Whether a letter was sent. */
  readonly resendGoogleCode = async () => {
    await google.sendCode()
    return google.code.sent
  }
  readonly enterGoogleCode = async (code: string) => {
    await google.enterCode(code)
    if (google.step !== 'emailCode') this.props.form.resetField('code')
  }

  /** «Создать аккаунт» of the sign-in, and back with «У меня есть аккаунт». */
  readonly openSignUp = () => {
    this.props.form.clearErrors()
    store.dismissSignIn()
    google.forgetProblem()
    this.steps.show('signUp')
  }
  readonly register = (credentials: Credentials) =>
    this.codeRequest.run(() => this.steps.register(credentials))
  /** «У меня есть код», when too many were asked for. */
  readonly enterLastCode = () => this.steps.enterLastCode()
  /** The password stays in the form: the account gets it together with the code. */
  private confirm(email: string) {
    this.props.form.resetField('code')
    store.dismissSignIn()
    void this.codeRequest.run(() => this.steps.confirmBeforeSignIn(email))
  }
  readonly enterCode = async (entry: CodeEntry) => {
    const redeemed = { password: null as string | null }
    await this.codeRequest.run(async () => {
      redeemed.password = await this.steps.redeem(entry)
    })
    const { password } = redeemed
    if (password !== null) await this.requestSignIn({ email: entry.email, password })
  }
  /** Asks for one more code, or signs in if the last one may have been accepted. Whether a letter was sent. */
  readonly resendCode = async (email: string) => {
    const password = this.steps.signsInBeforeResend()
    if (password !== null) await this.requestSignIn({ email, password })
    else await this.codeRequest.run(() => this.steps.resend(email))
    return this.steps.step === 'confirm' && this.steps.sent
  }
  /** «Изменить email» */
  readonly changeEmail = () => {
    this.props.form.resetField('code')
    // With a Google to link, the person was signing in to an account there is.
    this.steps.show(this.isExisting ? 'signIn' : 'signUp')
  }
  /** A code that was accepted works once, so a sign-in that did not follow it starts over from the sign-in. */
  private leaveConfirm() {
    if (this.steps.step !== 'confirm') return
    this.props.form.resetField('code')
    this.steps.showSignInAfterCode()
  }
  /** Whether the step with the code goes on after a sign-in that was only to tell of the code. */
  private async settleDoubt(answer: 'refused' | 'failed', credentials: Credentials) {
    const next = this.steps.settleDoubt(answer, () => {
      void this.codeRequest.run(() => this.steps.resend(credentials.email))
    })
    if (next === false) return false
    // What this sign-in met is not about the one the user asks for later.
    store.dismissSignIn()
    if (next !== true) await this.signInByPassword({ ...credentials, password: next })
    return true
  }

  /** «Забыли пароль?» */
  readonly openReset = () => {
    const { form } = this.props
    // The password that did not come to mind is not the new one.
    form.resetField('password')
    form.clearErrors()
    store.dismissSignIn()
    google.forgetProblem()
    this.reset.open()
  }

  /** «←» and the system back. */
  readonly goBack = () => {
    const { form, close } = this.props
    const { inner, isExisting, reset } = this
    if (inner === null && !isExisting) return close()
    if (inner === 'password') {
      if (!signInMethods.isBusy) signInMethods.closePassword()
      return
    }
    // An account that is being made or entered is waited for; the rest of Google can be given up.
    if (this.isEntering) return
    if (inner === 'googleWaiting') return google.cancel()
    if (inner === 'googleCode' || inner === 'accountMissing') {
      form.resetField('code')
      this.steps.show('signIn')
      return google.cancel()
    }
    if (inner === 'resetEmail' || inner === 'resetCode') {
      // A code on its way to sso may change the password, so its answer is waited for.
      if (reset.pending === 'redeem') return
      // The code is entered anew after its email, and the sign-in has a password of its own.
      form.resetField(inner === 'resetCode' ? 'code' : 'password')
      form.clearErrors()
      return reset.back()
    }
    if (this.codeRequest.isRunning) return
    form.clearErrors()
    if (inner === 'confirm') this.changeEmail()
    else if (inner === 'signUp') this.steps.show('signIn')
    else {
      store.dismissSignIn()
      google.backToQuestion()
    }
  }

  /** The page is closed: a sign-in that is not finished is given up. */
  readonly leave = () => {
    store.dismissSignIn()
    if (google.isOn) google.cancel()
  }

  private warn(warning: Warning | null) {
    runInAction(() => (this.warning = warning))
  }
}
