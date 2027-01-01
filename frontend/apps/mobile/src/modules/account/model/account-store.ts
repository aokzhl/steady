import { EmailNotConfirmed, type Account, type Credentials } from '@steady/native-session'
import { Command } from '@steady/stores'
import { makeAutoObservable, runInAction } from 'mobx'
import { mobileSession, readLocalAccount, signOutDevice } from '../service/mobile-session'

class AccountStore {
  account: Account | null = null
  /** The account whose session sso closed; Today keeps its tasks until a sign-in or sign-out. */
  lapsed: Account | null = null
  ready = false
  confirmed = false
  needsSignIn = false
  /** Why the account could not be read on the device or checked with Focus. Signing out does
   * not need that check, so its confirmation leaves this out. */
  checkError = ''
  /** «Выйти» was pressed elsewhere: the page of the account asks what it always does. */
  private signOutAsked = false
  /** What came of the Google of the account the device has just entered, until it is told. */
  notice: string | null = null
  private revision = 0
  private restoring: Promise<void> | null = null
  /** The account it signed in to, null if sso refused. */
  private readonly login = new Command(
    async (signIn: () => Promise<Account | null>) => ({ owner: await signIn() }),
    { onDone: ({ owner }) => owner && this.enter(owner) },
  )
  private readonly logout = new Command(signOutDevice, { onDone: () => this.forget() })

  constructor() {
    makeAutoObservable<this, 'login' | 'logout'>(this, { login: false, logout: false })
  }

  get busy() {
    return this.login.isRunning || this.logout.isRunning
  }
  /** While signing out the account's tasks close before its session ends. */
  get leaving() {
    return this.logout.isRunning
  }
  /** Whether the last sign-in failed because sso refused it, not for want of an answer. */
  get refused() {
    return this.login.result?.owner === null || this.isUnconfirmed
  }
  /** The password was right, and the email waits for the code of its registration. */
  get isUnconfirmed() {
    return this.login.failure?.error instanceof EmailNotConfirmed
  }
  /** Why signing in or out failed; empty if it did not. */
  get error() {
    if (this.logout.isFailed) return 'Не удалось сохранить выход на устройстве. Повторите попытку.'
    // The step with the code opens then, see `AccountPage`.
    if (this.isUnconfirmed) return ''
    if (this.login.isFailed) return 'Не удалось войти. Проверьте соединение и попробуйте ещё раз.'
    return this.refused ? 'Неверный email или пароль.' : ''
  }

  get workspaceOwner() {
    if (!this.ready || this.leaving) return null
    return this.account?.id ?? this.lapsed?.id ?? 'guest'
  }

  restore() {
    if (this.busy) return Promise.resolve()
    if (this.restoring) return this.restoring
    const revision = this.revision
    this.confirmed = false
    this.restoring = this.readAccount(revision).finally(() => {
      if (revision === this.revision)
        runInAction(() => {
          this.restoring = null
        })
    })
    return this.restoring
  }

  private async readAccount(revision: number) {
    try {
      if (!this.ready) {
        const local = await readLocalAccount()
        if (revision !== this.revision) return
        runInAction(() => {
          this.account = local.account
          this.lapsed = local.lapsed
          this.ready = true
        })
      }
      const owner = await mobileSession.getAccount()
      const { lapsed } = await readLocalAccount()
      if (revision !== this.revision) return
      runInAction(() => {
        if (this.account && !owner) this.needsSignIn = true
        this.lapsed = owner ? null : lapsed
        this.account = owner
        this.confirmed = !!owner
        this.checkError = ''
      })
    } catch {
      if (revision === this.revision)
        runInAction(() => {
          this.checkError = 'Не удалось проверить аккаунт. Повторите попытку.'
        })
    }
  }

  /** Whether it signed in; a second press while it is busy does nothing. */
  signIn(credentials: Credentials) {
    return this.logIn(() => mobileSession.signIn(credentials))
  }
  /** The same by what Google has opened. Why it did not work is told beside its button. */
  async enterGoogle(enter: () => Promise<Account | null>) {
    const isEntered = await this.logIn(enter)
    if (!isEntered && !this.busy) this.login.reset()
    return isEntered
  }
  private async logIn(signIn: () => Promise<Account | null>) {
    if (this.busy) return false
    this.begin()
    const done = await this.login.run(signIn)
    return !!done?.result.owner
  }
  /** Tells in the account the device has just entered what came of its Google. */
  async tellOfGoogle(coming: Promise<string | null>) {
    const id = this.account?.id
    const notice = await coming
    if (this.account?.id === id) runInAction(() => (this.notice = notice))
  }
  noticeTold() {
    this.notice = null
  }
  async signOut() {
    if (this.busy) return
    this.begin()
    await this.logout.run()
  }
  /** What was being read of the account before says nothing of it any more, nor do the last failures. */
  private begin() {
    ++this.revision
    this.restoring = null
    this.dismissFailures()
  }
  private enter(owner: Account) {
    this.account = owner
    this.lapsed = null
    this.confirmed = true
    this.needsSignIn = false
  }
  private forget() {
    this.notice = null
    this.account = null
    this.lapsed = null
    this.confirmed = false
    this.needsSignIn = false
  }
  private dismissFailures() {
    this.checkError = ''
    // One that still runs goes on.
    if (this.busy) return
    this.login.reset()
    this.logout.reset()
  }

  askSignOut() {
    this.signOutAsked = true
  }
  /** Whether it was asked for, once. */
  takeSignOutAsked() {
    const asked = this.signOutAsked
    this.signOutAsked = false
    return asked
  }

  dismissSignIn() {
    this.needsSignIn = false
    this.dismissFailures()
  }
}

export const accountStore = new AccountStore()
