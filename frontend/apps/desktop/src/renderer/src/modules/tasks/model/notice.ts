import { refusalOf } from '@steady/task-sync/task-refusal'
import { makeAutoObservable, observableRef, runInAction } from 'mobx'

/** What a command just did, with the way to undo it, or why it did nothing. */
export type Notice = {
  label: string
  /** The way back, and what to tell when it did not work; null without one. */
  undo: { run: () => Promise<void>; failure: string } | null
  /**
   * Where the focus is after the command, so that the notice is next to it in the page and the
   * keyboard reaches «Отменить»: at the list by default, else in the sidebar or at the quick add.
   */
  near?: 'sidebar' | 'line'
  /** The id of the task the undo leaves nothing of, with its subtasks. */
  takes?: string
  /** The occurrence that was just moved to another day. */
  moved?: string
}

/** How long a notice stays, in ms, as in the design. */
const shownFor = 5500

/**
 * The only notice of the window: a new one takes its place, and it goes away by itself or once it
 * is undone. It stays while the user is on it with the keyboard or its undo runs, so a failure can
 * be read and repeated.
 */
export class NoticeStore {
  notice: Notice | null = null
  /** Why it could not be undone, in the words of the space if it refused; null until then. */
  failure: string | null = null
  /** Whether the space refused the undo: another try would be refused as well. */
  refused = false
  /** While its undo runs. */
  pending = false
  /** When it was shown, for one that only moves to another place of the page. */
  shownAt = 0
  private isHeld = false
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor() {
    makeAutoObservable<this, 'isHeld' | 'timer'>(
      this,
      { notice: observableRef, isHeld: false, timer: false },
      { autoBind: true },
    )
  }

  show(notice: Notice) {
    this.notice = notice
    this.shownAt = performance.now()
    // The outcome of an earlier notice says nothing about this one.
    this.failure = null
    this.refused = false
    this.pending = false
    this.wait()
  }

  /** Keeps the notice while the focus is on it. */
  hold(isHeld: boolean) {
    if (this.isHeld === isHeld) return
    this.isHeld = isHeld
    this.wait()
  }

  /** Undoes what the notice tells; true once there is nothing to press any more, undone or refused. */
  async undo() {
    const { notice, pending } = this
    if (!notice || pending) return false
    this.failure = null
    this.pending = true
    this.wait()
    let refusal: string | null = null
    let isDone = true
    try {
      await notice.undo?.run()
    } catch (error) {
      refusal = refusalOf(error)
      isDone = false
    }
    runInAction(() => {
      if (this.notice !== notice) return
      this.pending = false
      if (isDone) this.notice = null
      else this.failure = refusal ?? notice.undo?.failure ?? null
      this.refused = refusal !== null
      this.wait()
    })
    return isDone || refusal !== null
  }

  /** Forgets the notice with its space. */
  end() {
    clearTimeout(this.timer)
  }

  private wait() {
    clearTimeout(this.timer)
    if (!this.notice || this.isHeld || this.pending) return
    this.timer = setTimeout(() => runInAction(() => (this.notice = null)), shownFor)
  }
}
