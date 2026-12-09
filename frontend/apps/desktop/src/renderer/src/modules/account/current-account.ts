import { makeObservable, observableRef, runInAction } from 'mobx'
import {
  getAccountContext,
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
      this.setState(unavailable)
      throw error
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
