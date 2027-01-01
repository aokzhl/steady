import { computed, makeObservable, observable, observableRef, runInAction } from 'mobx'
import { signOutWarning, switchesAccount } from '@steady/task-sync/delivery-note'
import {
  getAccountContext,
  googleApi,
  importGuest,
  leaveGuest,
  readGuestImport,
  readUnsentTaskChanges,
  signIn,
  signOut,
  type Account,
  type AccountContext,
  type Credentials,
  type GuestImportStatus,
} from '@/shared/api'

type AccountState = AccountContext | { kind: 'checking' }
const unavailable = { kind: 'unavailable', account: null, scope: null } as const

/** The dialog of the move of a guest into the account; see `guestImportStatus`. */
export type GuestImport = GuestImportStatus & {
  /** `asks` waits for the consent, `unread` could not tell what there is to move. */
  step: 'asks' | 'moving' | 'failed' | 'unread'
  /** «Оставить в гостевом режиме» did not work: the move goes on the next time the account opens. */
  notLeft?: boolean
}

/**
 * Whether a move was begun and is not known to have ended, over restarts of the window: a file of the guest that
 * cannot be read does not tell it.
 */
const begunMove = {
  key: 'steady.guest-import',
  get is() {
    return globalThis.localStorage?.getItem(this.key) === 'begun'
  },
  set(begun: boolean) {
    if (begun) globalThis.localStorage?.setItem(this.key, 'begun')
    else globalThis.localStorage?.removeItem(this.key)
  },
}

/** The id of the account a guest has signed in to and was not asked for yet, or has not answered; over restarts. */
const unansweredKey = 'steady.guest-offer'

const isAccount = (answer: unknown): answer is Account =>
  typeof answer === 'object' && answer !== null

class CurrentAccount {
  state: AccountState = { kind: 'checking' }
  /**
   * An answer that was lost left the account with another password than the one typed last. The
   * window shows the account anew after a sign-in, so its dialog cannot remember this.
   */
  earlierPassword = false
  /** The user asked for the sign-in elsewhere in the window, as next to what waits for it. */
  signInAsked = false
  /** «Выйти» was pressed elsewhere in the window, as in «Настройки». */
  signOutAsked = false
  /**
   * What the guest who has signed in could bring into the account, or a move that goes on; null for neither. A
   * refusal is not remembered: the next sign-in of the guest offers it again (Q20 (#136)).
   */
  guestImport: GuestImport | null = null
  /** The guest has signed in and was not asked yet: the account may take a while to be confirmed. */
  private asksGuest = false
  /** What the guest has is being read. */
  private readsGuest = false
  /** What to tell about the Google of the account once the guest is not asked any more. */
  private notice: string | null = null
  private unanswered = globalThis.localStorage?.getItem(unansweredKey) ?? null
  /** The scope that was looked at for a move that has not ended. */
  private lookedAt: string | null = null
  private read: Promise<AccountContext> | null = null

  constructor() {
    makeObservable<this, 'asksGuest' | 'readsGuest' | 'notice'>(this, {
      ...{ state: observableRef, guestImport: observableRef },
      ...{ earlierPassword: observable, signInAsked: observable, signOutAsked: observable },
      ...{ asksGuest: observable, readsGuest: observable, notice: observable },
      dueNotice: computed,
    })
  }

  /** The question about the data of the guest comes first. */
  get dueNotice() {
    const isAsked = this.guestImport !== null || this.asksGuest || this.readsGuest
    return isAsked || this.accountScope === null ? null : this.notice
  }
  /** Tells in the account the device has just entered what came of its Google. */
  async tellOfGoogle(coming: Promise<string | null>) {
    const account = this.accountId
    const notice = await coming
    if (this.accountId === account) runInAction(() => (this.notice = notice))
  }
  noticeTold() {
    runInAction(() => (this.notice = null))
  }
  private setAsksGuest(asks: boolean) {
    runInAction(() => (this.asksGuest = asks))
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

  askSignOut(ask: boolean) {
    runInAction(() => {
      this.signOutAsked = ask
    })
  }

  private setUnanswered(account: string | null) {
    this.unanswered = account
    if (account === null) globalThis.localStorage?.removeItem(unansweredKey)
    else globalThis.localStorage?.setItem(unansweredKey, account)
  }

  private setGuestImport(next: GuestImport | null) {
    runInAction(() => {
      this.guestImport = next
    })
  }

  /** Whether the account is open for a move; see `guestImportWaits`. */
  get canMove() {
    return this.accountScope !== null
  }

  /** The scope of an account, whose tasks are open whether or not Focus has just confirmed it. */
  get accountScope() {
    const { state } = this
    return state.kind === 'checking' || state.kind === 'guest' ? null : state.scope
  }
  /** Whose account is open, also while Focus has not confirmed it; null for a guest. */
  get accountId() {
    const { state } = this
    return 'account' in state ? (state.account?.id ?? null) : null
  }

  /**
   * Offers a guest who has signed in to move, once the account is confirmed, and goes on with a move they
   * agreed to before, which the end of the app may have broken off.
   */
  private async lookForGuest(): Promise<void> {
    const scope = this.accountScope
    if (!scope) return
    const asks = this.asksGuest && this.state.kind === 'signedIn'
    if (this.lookedAt === scope && !asks) return
    this.lookedAt = scope
    // One question: the account may be read again while this one is on its way.
    runInAction(() => {
      if (asks) this.asksGuest = false
      this.readsGuest = true
    })
    let status: GuestImportStatus | null
    try {
      status = await readGuestImport(scope)
    } catch (error) {
      console.error('Steady guest import', error)
      runInAction(() => (this.readsGuest = false))
      if (this.accountScope !== scope) return
      this.setAsksGuest(asks)
      // Anybody else did not ask for anything, and their tasks are in the account.
      if (asks || begunMove.is) this.setGuestImport({ step: 'unread', begun: null, offer: null })
      return
    }
    if (this.accountScope !== scope) {
      // The same account may have got another scope meanwhile: the guest was not asked yet.
      runInAction(() => {
        this.asksGuest ||= asks
        this.readsGuest = false
      })
      return asks ? this.lookForGuest() : undefined
    }
    if (status?.begun) {
      this.setGuestImport({ ...status, step: 'moving' })
      // The window goes on meanwhile.
      void this.importGuestData()
    } else {
      if (asks && !status?.offer) this.setUnanswered(null)
      this.setGuestImport(asks && status?.offer ? { ...status, step: 'asks' } : null)
    }
    runInAction(() => (this.readsGuest = false))
  }

  /** Closes the dialog and changes nothing: a consent that was given stands, and one that was not is refused. */
  closeGuestImport() {
    this.setAsksGuest(false)
    this.setUnanswered(null)
    this.setGuestImport(null)
  }

  /** «Оставить в гостевом режиме». */
  async leaveGuestData() {
    const [shown, scope] = [this.guestImport, this.accountScope]
    // The consent was kept with the first try.
    if (shown?.step === 'failed' && shown.begun !== 'taken') {
      try {
        if (!scope) throw new Error('Аккаунт недоступен.')
        await leaveGuest(scope)
        begunMove.set(false)
      } catch (error) {
        console.error('Steady guest import', error)
        // Closed meanwhile, there is nobody to tell.
        if (this.guestImport) this.setGuestImport({ ...shown, notLeft: true })
        return
      }
    }
    this.closeGuestImport()
  }

  /** «Перенести», and «Повторить» after a failure of it or of the reading before. */
  async importGuestData() {
    const [shown, scope] = [this.guestImport, this.accountScope]
    if (!shown || !scope) return
    if (shown.step === 'unread') {
      this.lookedAt = null
      return this.lookForGuest()
    }
    const { begun, offer } = shown
    this.setGuestImport({ begun, offer, step: 'moving' })
    begunMove.set(true)
    this.setUnanswered(null)
    // Another scope is another account or the guest again: the dialog is not theirs.
    const show = (next: GuestImport | null) => {
      if (this.accountScope === scope) this.setGuestImport(next)
    }
    try {
      await importGuest(scope)
      begunMove.set(false)
      show(null)
    } catch (error) {
      console.error('Steady guest import', error)
      // Whether the account has everything already decides what is left to choose.
      const status = await readGuestImport(scope).catch(() => null)
      show({ begun: status?.begun ?? begun, offer, step: 'failed' })
    }
  }

  private setState(state: AccountState) {
    runInAction(() => {
      this.state = state
    })
    const account = 'account' in state ? state.account?.id : undefined
    // The app was closed over the offer: this window has not looked yet.
    if (account !== undefined && this.lookedAt === null)
      this.setAsksGuest(this.unanswered === account)
    if (state.kind === 'guest') {
      this.setAsksGuest(false)
      this.noticeTold()
      this.setUnanswered(null)
      this.lookedAt = null
      this.setGuestImport(null)
    }
    void this.lookForGuest()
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
    const answer = await this.enter(() => signIn(credentials))
    if (answer === null) return 'wrongPassword'
    return answer === 'emailNotConfirmed' ? answer : 'signedIn'
  }

  /** Enters the account Google leads to; false if it has been given up meanwhile. */
  async enterGoogle() {
    return (await this.enter(() => googleApi.enter())) !== null
  }

  /** Whatever follows a sign-in, by whichever way. */
  private async enter<Refused>(send: () => Promise<Account | Refused>) {
    const wasGuest = this.state.kind === 'guest'
    try {
      const answer = await send()
      if (!isAccount(answer)) return answer
      if (wasGuest) {
        this.setAsksGuest(true)
        this.setUnanswered(answer.id)
      }
      await this.changed()
      return answer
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
