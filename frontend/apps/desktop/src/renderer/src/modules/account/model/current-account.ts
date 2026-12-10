import { makeObservable, observableRef, runInAction } from 'mobx'
import {
  getAccountContext,
  readUnsentTaskChanges,
  signIn,
  signOut,
  type AccountContext,
  type Credentials,
} from '@/shared/api'

type AccountState = AccountContext | { kind: 'checking' }
const unavailable = { kind: 'unavailable', account: null, scope: null } as const

class CurrentAccount {
  state: AccountState = { kind: 'checking' }
  private read: Promise<AccountContext> | null = null

  constructor() {
    makeObservable(this, { state: observableRef })
  }

  /**
   * A confirmed account keeps its tasks, also offline from the local copy and after sso has
   * closed its session, until the next sign-in or sign-out.
   */
  get hasAccountTasks() {
    const { state } = this
    return (
      state.kind === 'signedIn' ||
      state.kind === 'signInRequired' ||
      (state.kind === 'unavailable' && state.account !== null)
    )
  }

  private setState(state: AccountState) {
    runInAction(() => {
      this.state = state
    })
  }

  async refresh() {
    if (this.read) return
    const read = Promise.resolve().then(getAccountContext)
    this.read = read
    try {
      const context = await read
      if (this.read === read) this.setState(context)
    } catch {
      if (this.read === read) this.setState(unavailable)
    } finally {
      if (this.read === read) this.read = null
    }
  }

  private async changed() {
    this.read = null
    this.setState({ kind: 'checking' })
    await this.refresh()
  }

  async signIn(credentials: Credentials): Promise<boolean> {
    try {
      if (!(await signIn(credentials))) return false
      await this.changed()
      return true
    } catch (error) {
      this.read = null
      await this.refresh()
      throw error
    }
  }

  /** Task changes that sign-out would leave unsent on this device; null when unknown. */
  async unsentTaskChanges(): Promise<number | null> {
    try {
      return await readUnsentTaskChanges()
    } catch {
      return null
    }
  }

  async signOut() {
    try {
      await signOut()
      await this.changed()
    } catch (error) {
      this.read = null
      this.setState(unavailable)
      throw error
    }
  }
}

export const currentAccount = new CurrentAccount()
