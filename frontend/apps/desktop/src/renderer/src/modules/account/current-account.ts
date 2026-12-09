import { makeObservable, observableRef, runInAction } from 'mobx'

import { z } from 'zod'
import { getAccount, signIn, signOut, type Account, type Credentials } from '@/shared/api'

type AccountState =
  | { kind: 'checking' }
  | { kind: 'guest' }
  | { kind: 'signedIn'; account: Account }
  | { kind: 'unavailable'; account: Account | null }

const ownerKey = 'steady.last-account'
const localOwner = z.object({ id: z.uuid(), email: z.string().min(1) })

function lastAccount(): Account | null {
  try {
    const saved = globalThis.window?.localStorage.getItem(ownerKey)
    return saved ? localOwner.parse(JSON.parse(saved)) : null
  } catch {
    return null
  }
}

class CurrentAccount {
  state: AccountState = { kind: 'checking' }
  private read: Promise<Account | null> | null = null

  constructor() {
    makeObservable(this, { state: observableRef })
  }

  get taskOwner() {
    if (this.state.kind === 'guest') return 'guest'
    if (this.state.kind === 'checking') return null
    return this.state.account?.id ?? null
  }

  private setAccount(account: Account | null) {
    if (account) globalThis.window?.localStorage.setItem(ownerKey, JSON.stringify(account))
    else globalThis.window?.localStorage.removeItem(ownerKey)
    runInAction(() => {
      this.state = account ? { kind: 'signedIn', account } : { kind: 'guest' }
    })
  }

  async refresh() {
    if (this.read) return
    const read = getAccount()
    this.read = read
    try {
      const account = await read
      if (this.read === read) this.setAccount(account)
    } catch {
      if (this.read === read)
        runInAction(() => {
          this.state = { kind: 'unavailable', account: lastAccount() }
        })
    } finally {
      if (this.read === read) this.read = null
    }
  }

  async signIn(credentials: Credentials): Promise<boolean> {
    const account = await signIn(credentials)
    if (!account) return false
    this.read = null
    this.setAccount(account)
    return true
  }

  async signOut() {
    await signOut()
    this.read = null
    this.setAccount(null)
  }
}

export const currentAccount = new CurrentAccount()
