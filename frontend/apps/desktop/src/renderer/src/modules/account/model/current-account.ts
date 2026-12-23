import { makeObservable, observable, observableRef, runInAction } from 'mobx'
import { signOutWarning, switchesAccount } from '@steady/task-sync/delivery-note'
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
  /**
   * An answer that was lost left the account with another password than the one typed last. The
   * window shows the account anew after a sign-in, so its dialog cannot remember this.
   */
  earlierPassword = false
  /** The user asked for the sign-in elsewhere in the window, as next to what waits for it. */
  signInAsked = false
  private read: Promise<AccountContext> | null = null

  constructor() {
    makeObservable(this, {
      state: observableRef,
      earlierPassword: observable,
      signInAsked: observable,
    })
  }

  tellEarlierPassword(tell: boolean) {
    runInAction(() => {
      this.earlierPassword = tell
    })
  }

  askSignIn(ask: boolean) {
    // sso may have closed the session since the window looked: then the dialog has the sign-in.
    if (ask) void this.refresh()
    runInAction(() => {
      this.signInAsked = ask
    })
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

  async signIn(
    credentials: Credentials,
  ): Promise<'signedIn' | 'wrongPassword' | 'emailNotConfirmed'> {
    try {
      const answer = await signIn(credentials)
      if (answer === null) return 'wrongPassword'
      if (answer === 'emailNotConfirmed') return answer
      await this.changed()
      return 'signedIn'
    } catch (error) {
      this.read = null
      await this.refresh()
      throw error
    }
  }

  /**
   * Task changes that leaving the stored account, by signing out or by signing in to another one
   * from its closed session, would leave unsent on this device; null when unknown.
   */
  async unsentTaskChanges(): Promise<number | null> {
    try {
      return await readUnsentTaskChanges()
    } catch {
      return null
    }
  }

  /**
   * What to tell before signing in with `email`: from the session sso closed for an account,
   * signing in to another one leaves the account's unsent task changes on this device. Null when
   * nothing waits or the sign-in returns to the same account.
   */
  async signInWarning(email: string): Promise<string | null> {
    const { state } = this
    if (state.kind !== 'signInRequired' || !switchesAccount(state.account.email, email)) return null
    return signOutWarning(await this.unsentTaskChanges(), state.account.email)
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
