import type { Account, Credentials } from '@steady/native-session'
import { makeAutoObservable, runInAction } from 'mobx'
import { mobileSession, readLocalAccount } from '../service/mobile-session'

class AccountStore {
  account: Account | null = null
  ready = false
  confirmed = false
  busy = false
  needsSignIn = false
  error = ''
  private revision = 0
  private restoring: Promise<void> | null = null

  constructor() {
    makeAutoObservable(this)
  }

  get workspaceOwner() {
    return this.ready ? (this.account?.id ?? 'guest') : null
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
        const owner = await readLocalAccount()
        if (revision !== this.revision) return
        runInAction(() => {
          this.account = owner
          this.ready = true
        })
      }
      const owner = await mobileSession.getAccount()
      if (revision !== this.revision) return
      runInAction(() => {
        if (this.account && !owner) this.needsSignIn = true
        this.account = owner
        this.confirmed = !!owner
        this.error = ''
      })
    } catch {
      if (revision === this.revision)
        runInAction(() => {
          this.error = 'Не удалось проверить аккаунт. Повторите попытку.'
        })
    }
  }

  async signIn(credentials: Credentials) {
    if (this.busy) return false
    ++this.revision
    this.restoring = null
    this.busy = true
    this.error = ''
    try {
      const owner = await mobileSession.signIn(credentials)
      runInAction(() => {
        if (owner) {
          this.account = owner
          this.confirmed = true
          this.needsSignIn = false
        } else {
          this.error = 'Неверный email или пароль.'
        }
      })
      return !!owner
    } catch {
      runInAction(() => {
        this.error = 'Не удалось войти. Проверьте соединение и попробуйте ещё раз.'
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
    this.error = ''
    try {
      await mobileSession.signOut()
      runInAction(() => {
        this.account = null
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
      })
    }
  }

  dismissSignIn() {
    this.needsSignIn = false
    this.error = ''
  }
}

export const accountStore = new AccountStore()
