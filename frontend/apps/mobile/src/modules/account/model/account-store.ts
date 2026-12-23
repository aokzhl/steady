import { EmailNotConfirmed, type Account, type Credentials } from '@steady/native-session'
import { makeAutoObservable, runInAction } from 'mobx'
import { mobileSession, readLocalAccount, signOutDevice } from '../service/mobile-session'

class AccountStore {
  account: Account | null = null
  /** The account whose session sso closed; Today keeps its tasks until a sign-in or sign-out. */
  lapsed: Account | null = null
  ready = false
  confirmed = false
  busy = false
  /** Set while signing out: the account's tasks close before its session ends. */
  leaving = false
  needsSignIn = false
  /** Why signing in or out failed. */
  error = ''
  /** Whether the last sign-in failed because sso refused it, not for want of an answer. */
  refused = false
  /** Why the account could not be read on the device or checked with Focus. Signing out does
   * not need that check, so its confirmation leaves this out. */
  checkError = ''
  /** «Выйти» was pressed elsewhere: the page of the account asks what it always does. */
  private signOutAsked = false
  private revision = 0
  private restoring: Promise<void> | null = null

  constructor() {
    makeAutoObservable(this)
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

  async signIn(credentials: Credentials) {
    if (this.busy) return false
    ++this.revision
    this.restoring = null
    this.busy = true
    this.refused = false
    this.error = ''
    this.checkError = ''
    try {
      const owner = await mobileSession.signIn(credentials)
      runInAction(() => {
        if (owner) {
          this.account = owner
          this.lapsed = null
          this.confirmed = true
          this.needsSignIn = false
        } else {
          this.refused = true
          this.error = 'Неверный email или пароль.'
        }
      })
      return !!owner
    } catch (error) {
      runInAction(() => {
        this.refused = error instanceof EmailNotConfirmed
        this.error = this.refused
          ? 'Подтвердите email в Steady для Mac.'
          : 'Не удалось войти. Проверьте соединение и попробуйте ещё раз.'
      })
      return false
    } finally {
      runInAction(() => {
        this.busy = false
      })
    }
  }

  async signOut() {
    if (this.busy) return
    ++this.revision
    this.restoring = null
    this.busy = true
    this.leaving = true
    this.error = ''
    this.checkError = ''
    try {
      await signOutDevice()
      runInAction(() => {
        this.account = null
        this.lapsed = null
        this.confirmed = false
        this.needsSignIn = false
      })
    } catch {
      runInAction(() => {
        this.error = 'Не удалось сохранить выход на устройстве. Повторите попытку.'
      })
    } finally {
      runInAction(() => {
        this.busy = false
        this.leaving = false
      })
    }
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
    this.error = ''
    this.checkError = ''
  }
}

export const accountStore = new AccountStore()
