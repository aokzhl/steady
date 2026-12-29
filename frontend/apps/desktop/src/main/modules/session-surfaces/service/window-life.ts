import type { BrowserWindow } from 'electron'

type LifeWindow = Pick<
  BrowserWindow,
  'hide' | 'show' | 'showInactive' | 'isMinimized' | 'restore' | 'isFullScreen' | 'setFullScreen'
> & { once: (event: 'leave-full-screen', run: () => void) => unknown }
type Preventable = { preventDefault: () => void }

type WindowLifePorts = {
  /** The window of Steady; null once it is gone. */
  window: () => LifeWindow | null
  /** Makes a new one. */
  start: () => void
  /** Asks its page to save what is typed, and the user about what cannot be. */
  askPage: () => void
  /** Settles once the page answers anything at all: one that hangs does not. */
  pageAnswers: () => Promise<unknown>
  /**
   * Asks in place of a page that hangs whether to quit without what is typed. `signal` takes the question
   * away: the page answers again.
   */
  askUser: (signal: AbortSignal) => Promise<boolean>
  /** Whether the page holds input that is not saved. */
  isUnsaved: () => boolean
  quit: () => void
  /** The checks take the focus from no app. */
  background: boolean
}

/** How long a page may say nothing before it counts as hanging, and how often it is asked, in ms. */
const patience = 3_000
const pause = 1_000
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * The window of Steady lives as long as the app: closing hides it with everything typed in it, and the session goes
 * on. Quitting asks its page first, before any window closes: whoever stays has all of them as they were. A page
 * that hangs cannot ask, so then the system does.
 */
export function createWindowLife({
  window,
  start,
  askPage,
  pageAnswers,
  askUser,
  isUnsaved,
  quit,
  background,
}: WindowLifePorts) {
  let quitting = false
  /** The user chose to leave what is not saved behind, or all of it is saved. */
  let mayLeave = false
  /** Quitting waits for the page, which has neither answered nor shown its question. */
  let waiting = false
  let watching = false
  /** Takes the question of the system away while it is there. */
  let dropQuestion: (() => void) | null = null
  /** The user has stayed without the page: what it answers to that request comes too late. */
  let stayed = false
  /** The window goes once it is out of the full screen, unless it is shown again before. */
  let hidesLater = false

  function hide(hidden: LifeWindow) {
    if (!hidden.isFullScreen()) return hidden.hide()
    // Hidden in full screen, it leaves an empty desktop behind.
    if (!hidesLater)
      hidden.once('leave-full-screen', () => {
        if (hidesLater) hidden.hide()
        hidesLater = false
      })
    hidesLater = true
    hidden.setFullScreen(false)
  }

  function show() {
    const shown = window()
    hidesLater = false
    if (!shown) return start()
    if (background) return shown.showInactive()
    if (shown.isMinimized()) shown.restore()
    shown.show()
  }

  function leave() {
    mayLeave = true
    quit()
  }

  async function askInstead() {
    const question = new AbortController()
    dropQuestion = () => question.abort()
    // The question stands on the window.
    show()
    const leaves = await askUser(question.signal).catch(() => false)
    if (question.signal.aborted) return
    dropQuestion = null
    waiting = false
    stayed = !leaves
    if (leaves) leave()
  }

  /** While the page answers it may save for as long as it needs. */
  async function watchPage() {
    if (watching) return
    watching = true
    while (waiting && isUnsaved()) {
      const answers = pageAnswers().then(
        () => true,
        // The page is gone or another one, which is no hanging.
        () => true,
      )
      const isHeard = await Promise.race([answers, wait(patience).then(() => false)])
      if (isHeard) await wait(pause)
      else if (waiting && isUnsaved()) await askInstead()
    }
    watching = false
    if (!waiting) return
    // All of it is saved, but the page hangs before it says that Steady may quit.
    waiting = false
    quit()
  }

  /** The page has taken the matter over: it answered, or asks by itself. */
  function heard() {
    waiting = false
    dropQuestion?.()
    dropQuestion = null
  }

  return {
    /** For `before-quit`. */
    beforeQuit(event: Preventable) {
      if (!isUnsaved() || mayLeave) {
        quitting = true
        return
      }
      event.preventDefault()
      // It is asked already, maybe out of sight.
      if (dropQuestion) return show()
      stayed = false
      waiting = true
      askPage()
      void watchPage()
    },
    /** For the `close` of the window: its red button and ⌘W, or quitting. */
    close(event: Preventable) {
      const closing = window()
      if (quitting || !closing) return
      event.preventDefault()
      hide(closing)
    },
    /** What the page or the user answered. */
    answer(leaves: boolean) {
      if (stayed) return
      heard()
      if (leaves) leave()
      else mayLeave = false
    },
    /** The page shows its own question, for which the window has to be there. */
    questionShown() {
      stayed = false
      heard()
      show()
    },
    /** Shows the window as it was left, or a new one. */
    show,
    isQuitting: () => quitting,
  }
}
