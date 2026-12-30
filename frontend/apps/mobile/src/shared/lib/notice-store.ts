import { makeAutoObservable, observableRef, runInAction } from 'mobx'
import { AccessibilityInfo } from 'react-native'

/** What a command just did, with the way to undo it, or why it did nothing. */
export type Notice = { label: string } & (Undoable | { undo: null })

type Undoable = {
  /** What to tell when it could not be undone. */
  failure: string
  /** Why it cannot be undone at all, told instead of `failure`; null when trying again may help. */
  refusal?: (error: unknown) => string | null
  undo: () => Promise<void>
}

/** How long a notice stays, in ms, as in the design. */
const shownFor = 5_500
/** With a screen reader on it takes longer to hear the notice and to reach its button. */
const shownForReader = 60_000

/**
 * The only notice of a screen: a new one takes its place, and it goes away by itself or once it
 * is undone. Its time starts anew when it could not be undone, so the user can try again.
 */
export class NoticeStore {
  private notice: Notice | null = null
  /** Why it could not be undone; null until then. */
  private failure: string | null = null
  private isRefused = false
  /** While its undo runs. */
  isPending = false
  /** The open sheets that show the notice instead of what is under them, by their ids. */
  private sheets: readonly string[] = []
  /** Whether VoiceOver or TalkBack is on. */
  private hasReader = false
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor() {
    makeAutoObservable<this, 'notice' | 'sheets' | 'hasReader' | 'timer' | 'wait' | 'tell'>(
      this,
      {
        notice: observableRef,
        sheets: observableRef,
        hasReader: false,
        timer: false,
        wait: false,
        tell: false,
      },
      { autoBind: true },
    )
  }

  /** What the notice says now; null without one. */
  get text() {
    return this.notice && (this.failure ?? this.notice.label)
  }
  get isFailed() {
    return this.failure !== null
  }
  /** Nothing is left to undo, so the notice has no button. */
  get isFinal() {
    return this.isRefused || this.notice?.undo === null
  }

  show(notice: Notice) {
    this.notice = notice
    // The outcome of an earlier notice says nothing about this one.
    this.failure = null
    this.isRefused = false
    this.isPending = false
    this.wait()
    this.tell()
  }

  async undo() {
    const { notice } = this
    if (notice === null || this.isPending) return
    clearTimeout(this.timer)
    this.failure = null
    this.isPending = true
    let failed: { refusal: string | null } | null = null
    try {
      await notice.undo?.()
    } catch (error) {
      failed = { refusal: (notice.undo && notice.refusal?.(error)) ?? null }
    }
    runInAction(() => {
      if (this.notice !== notice) return
      this.isPending = false
      if (failed === null || notice.undo === null) {
        this.notice = null
        return
      }
      this.failure = failed.refusal ?? notice.failure
      this.isRefused = failed.refusal !== null
      this.wait()
      this.tell()
    })
  }

  /** The sheet that shows the notice, the one opened last; null when the screen does. */
  get sheet() {
    return this.sheets.at(-1) ?? null
  }
  /** Shows the notice in a sheet until the returned stop is called. */
  showIn(sheet: string) {
    this.sheets = [...this.sheets, sheet]
    return () =>
      runInAction(() => {
        this.sheets = this.sheets.filter((each) => each !== sheet)
      })
  }

  /** Follows the screen reader until the returned stop is called, which forgets the notice. */
  start() {
    let isActive = true
    const set = (isOn: boolean) => {
      if (!isActive || this.hasReader === isOn) return
      this.hasReader = isOn
      if (this.notice !== null && !this.isPending) this.wait()
    }
    const changed = AccessibilityInfo.addEventListener('screenReaderChanged', set)
    void AccessibilityInfo.isScreenReaderEnabled().then(set)
    return () => {
      isActive = false
      changed.remove()
      clearTimeout(this.timer)
    }
  }

  private wait() {
    clearTimeout(this.timer)
    this.timer = setTimeout(
      () => runInAction(() => (this.notice = null)),
      this.hasReader ? shownForReader : shownFor,
    )
  }
  private tell() {
    // The sheet that closes as the notice comes is announced too, so the notice waits for it.
    if (this.text !== null)
      AccessibilityInfo.announceForAccessibilityWithOptions(this.text, { queue: true })
  }
}
