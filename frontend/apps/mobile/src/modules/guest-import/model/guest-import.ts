import type { GuestImportStatus } from '@steady/task-sync'
import { computed, makeObservable, observable, observableRef, reaction, runInAction } from 'mobx'
import { accountStore } from '@/modules/account'
import { leaveGuestData, moveGuest, readGuestMove } from '@/modules/task-space'
import { begunMove, openQuestion } from '../api/begun-move'

/** What the page of the move shows; see `guestImportStatus`. */
export type GuestImport = GuestImportStatus & {
  /** `asks` waits for the consent, `unread` could not tell what there is to move. */
  step: 'asks' | 'moving' | 'failed' | 'unread'
  /** The consent could not be taken back. */
  notLeft?: boolean
}

const report = (error: unknown) => console.error('Steady guest import', error)

/**
 * The move of a guest into the account they signed in to, by the rules of the Mac. The files are in
 * `task-space`; this tells when to ask, and what is on the page.
 */
class GuestImports {
  /**
   * What the guest who has signed in could bring into the account, or a move that goes on; null for neither. A
   * refusal is not remembered: the next sign-in of the guest offers it again (Q20 (#136)).
   */
  shown: GuestImport | null = null
  /** The guest has signed in and was not asked yet: Focus may take a while to confirm the account. */
  private asksGuest = false
  /** What the guest has is being read. */
  private readsGuest = false
  /** The account that was looked at for a move that has not ended. */
  private lookedAt: string | null = null
  private looking: Promise<void> = Promise.resolve()
  /** Who had the workspace last, the guest or an account. */
  private before: string | null = null

  constructor() {
    makeObservable<this, 'asksGuest' | 'readsGuest'>(this, {
      ...{ shown: observableRef, asksGuest: observable, readsGuest: observable },
      isAsking: computed,
    })
  }

  /** Whether the guest is asked, or may still be: whatever else there is to tell waits. */
  get isAsking() {
    return this.shown !== null || this.asksGuest || this.readsGuest
  }
  private setAsksGuest(asks: boolean) {
    runInAction(() => (this.asksGuest = asks))
  }

  private show(next: GuestImport | null) {
    runInAction(() => {
      this.shown = next
    })
  }

  /** The account whose tasks are open, whether or not Focus has just confirmed it; null without one. */
  private get account() {
    const owner = accountStore.workspaceOwner
    return owner === 'guest' ? null : owner
  }
  /** Whether the account is open for a move; see `guestImportWaits`. */
  get canMove() {
    return this.account !== null
  }

  /** Follows who has the workspace until the returned stop. */
  follow() {
    return reaction(
      () => [accountStore.workspaceOwner, accountStore.confirmed] as const,
      ([owner]) => {
        // It is not known for a moment, as while the account is being left.
        if (owner === null) return
        const starts = this.before === null
        if (owner === 'guest') {
          this.setAsksGuest(false)
          void openQuestion.set(null)
          this.lookedAt = null
          this.show(null)
        } else if (this.before === 'guest') {
          this.setAsksGuest(true)
          void openQuestion.set(owner)
        } else if (this.before !== null && this.before !== owner) this.show(null)
        this.before = owner
        this.looking = starts && owner !== 'guest' ? this.askAgain(owner) : this.look()
      },
      { fireImmediately: true },
    )
  }

  /** Goes on with the question the app ended with, before anything else is looked for. */
  private async askAgain(account: string) {
    const asked = (await openQuestion.of()) === account
    if (asked && this.account === account) this.setAsksGuest(true)
    await this.look()
  }

  /** Settles once it is known what to ask the guest who has just signed in. */
  looked = () => this.looking

  /**
   * Offers a guest who has signed in to move, once Focus has confirmed the account, and goes on with a move they
   * agreed to before, which the end of the app has broken off.
   */
  private async look(): Promise<void> {
    const { account } = this
    if (account === null) return
    const asks = this.asksGuest && accountStore.confirmed
    if (this.lookedAt === account && !asks) return
    this.lookedAt = account
    // One question: the account may be read again while this one is on its way.
    runInAction(() => {
      if (asks) this.asksGuest = false
      this.readsGuest = true
    })
    try {
      await this.read(account, asks)
    } finally {
      runInAction(() => (this.readsGuest = false))
    }
  }
  private async read(account: string, asks: boolean) {
    let status: GuestImportStatus
    try {
      status = await readGuestMove(account)
    } catch (error) {
      report(error)
      // Anybody else did not ask for anything, and their tasks are in the account.
      const concerns = asks || (await begunMove.is())
      if (this.account !== account) return
      this.setAsksGuest(asks)
      if (concerns) this.show({ step: 'unread', begun: null, offer: null })
      return
    }
    if (this.account !== account) return
    // The consent is in the file of the guest, or there is nothing to ask.
    if (status.begun || (asks && !status.offer)) void openQuestion.set(null)
    if (status.begun) {
      this.show({ ...status, step: 'moving' })
      // The page tells how it goes.
      void this.move()
    } else {
      // The mark was left by a move whose end could not be kept.
      void begunMove.set(false)
      if (asks) this.show(status.offer && { ...status, step: 'asks' })
      else if (this.shown?.step === 'unread') this.show(null)
    }
  }

  /** Closes the page and changes nothing: a consent that was given stands, one that was not is refused. */
  close() {
    if (this.shown?.step === 'moving') return
    this.setAsksGuest(false)
    void openQuestion.set(null)
    this.show(null)
  }

  /** «Оставить в гостевом режиме». */
  async leave() {
    const { shown, account } = this
    // The consent was kept with the first try.
    if (shown?.step === 'failed' && shown.begun !== 'taken') {
      try {
        if (account === null) throw new Error('Аккаунт недоступен.')
        await leaveGuestData(account)
        await begunMove.set(false)
      } catch (error) {
        report(error)
        // Closed meanwhile, there is nobody to tell.
        if (this.shown === shown) this.show({ ...shown, notLeft: true })
        return
      }
      if (this.shown !== shown) return
    }
    this.close()
  }

  /** «Перенести», and «Повторить» after a failure of it or of the reading before. */
  async move() {
    const { shown, account } = this
    if (!shown || account === null) return
    if (shown.step === 'unread') {
      this.lookedAt = null
      return (this.looking = this.look())
    }
    const { begun, offer } = shown
    this.show({ begun, offer, step: 'moving' })
    /** Another account, or the guest again: the page is not theirs. */
    const show = (next: GuestImport | null) => {
      if (this.account === account) this.show(next)
    }
    await begunMove.set(true)
    try {
      await moveGuest(account)
      await begunMove.set(false)
      await openQuestion.set(null)
      show(null)
    } catch (error) {
      report(error)
      // Whether the account has everything already decides what is left to choose.
      const status = await readGuestMove(account).catch(() => null)
      if (status?.begun) await openQuestion.set(null)
      show({ begun: status?.begun ?? begun, offer, step: 'failed' })
    }
  }
}

export const guestImports = new GuestImports()
