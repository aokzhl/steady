import { makeObservable, observableRef, runInAction } from 'mobx'

import { getAccount, signIn, type Account, type Credentials } from '@/shared/api'

type AccountState =
  | { kind: 'checking' }
  | { kind: 'guest' }
  | { kind: 'signedIn'; account: Account }
  | { kind: 'unavailable' }

class CurrentAccount {
  state: AccountState = { kind: 'checking' }
  private read: Promise<Account | null> | null = null

  constructor() {
    makeObservable(this, { state: observableRef })
  }

  async refresh() {
    if (this.read) return
    const read = getAccount()
    this.read = read
    let state: AccountState
    try {
      const account = await read
      state = account ? { kind: 'signedIn', account } : { kind: 'guest' }
    } catch {
      state = { kind: 'unavailable' }
    }
    // A successful sign-in supersedes an older account check.
    if (this.read !== read) return
    this.read = null
    runInAction(() => {
      this.state = state
    })
  }

  async signIn(credentials: Credentials): Promise<boolean> {
    const account = await signIn(credentials)
    if (!account) return false
    this.read = null
    runInAction(() => {
      this.state = { kind: 'signedIn', account }
    })
    return true
  }
}

export const currentAccount = new CurrentAccount()
