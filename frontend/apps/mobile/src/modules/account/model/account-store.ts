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
  private revision = 0
  private restoring: Promise<void> | null = null
  /** The account it signed in to, null if sso refused. */
  private readonly login = new Command(
    async (credentials: Credentials) => ({ owner: await mobileSession.signIn(credentials) }),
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
    const { failure, result } = this.login
    return result?.owner === null || failure?.error instanceof EmailNotConfirmed
  }
  /** Why signing in or out failed; empty if it did not. */
  get error() {
    if (this.logout.isFailed) return 'Не удалось сохранить выход на устройстве. Повторите попытку.'
    if (this.login.isFailed)
      return this.refused
        ? 'Подтвердите email в Steady для Mac.'
        : 'Не удалось войти. Проверьте соединение и попробуйте ещё раз.'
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
  async signIn(credentials: Credentials) {
    if (this.busy) return false
    this.begin()
    const done = await this.login.run(credentials)
    return !!done?.result.owner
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
