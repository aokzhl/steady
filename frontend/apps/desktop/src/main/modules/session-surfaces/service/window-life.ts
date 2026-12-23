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
  /** Whether the page holds input that is not saved. */
  isUnsaved: () => boolean
  quit: () => void
  /** The checks take the focus from no app. */
  background: boolean
}

/**
 * The window of Steady lives as long as the app: closing hides it with everything typed in it, and the session goes
 * on. Quitting asks its page first, before any window closes: whoever stays has all of them as they were.
 */
export function createWindowLife({
  window,
  start,
  askPage,
  isUnsaved,
  quit,
  background,
}: WindowLifePorts) {
  let quitting = false
  /** The user chose to leave what is not saved behind, or all of it is saved. */
  let mayLeave = false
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

  return {
    /** For `before-quit`. */
    beforeQuit(event: Preventable) {
      if (isUnsaved() && !mayLeave) {
        event.preventDefault()
        askPage()
      } else quitting = true
    },
    /** For the `close` of the window: its red button and ⌘W, or quitting. */
    close(event: Preventable) {
      const closing = window()
      if (quitting || !closing) return
      event.preventDefault()
      hide(closing)
    },
    /** What the page or the user answered. */
    answer(leave: boolean) {
      mayLeave = leave
      if (leave) quit()
    },
    /** Shows the window as it was left, or a new one. */
    show() {
      const shown = window()
      hidesLater = false
      if (!shown) return start()
      if (background) return shown.showInactive()
      if (shown.isMinimized()) shown.restore()
      shown.show()
    },
    isQuitting: () => quitting,
  }
}
