import type { App, PowerMonitor } from 'electron'

/**
 * Pauses the session as the user goes away; nothing goes on by itself after. On macOS Electron tells
 * `suspend` before the Mac falls asleep, `lock-screen` for a locked screen, in either order when both come,
 * `user-did-resign-active` once another user of the Mac takes it, whether or not the screen is locked,
 * and `shutdown` before it closes the apps. The pause is of the moment of the event: if the Mac sleeps
 * before it is written, it is written on waking.
 */
export function pauseWhenAway(power: Pick<PowerMonitor, 'on'>, pause: () => Promise<void>) {
  const away = () =>
    // The session stays on a pause in memory, and the window offers to write it again.
    void pause().catch((error: unknown) => console.error('Steady session', error))
  power.on('suspend', away)
  power.on('lock-screen', away)
  power.on('user-did-resign-active', away)
  power.on('shutdown', away)
}

/** How long the app waits for its file as it quits; after that the last checkpoint has the session. */
const longestClosing = 3000

/**
 * Quits only once `close` has written the pause of the session. It waits for `will-quit` and not for
 * `before-quit`: until the windows are closed the user may still stay with what is not saved.
 */
export function closeBeforeQuit(
  app: Pick<App, 'quit'> & {
    on: (event: 'will-quit', run: (event: Electron.Event) => void) => unknown
  },
  close: () => Promise<void>,
) {
  let closing: 'not yet' | 'now' | 'done' = 'not yet'
  app.on('will-quit', (event) => {
    if (closing === 'done') return
    event.preventDefault()
    if (closing === 'now') return
    closing = 'now'
    const late = new Promise<void>((resolve) => setTimeout(resolve, longestClosing))
    void Promise.race([close(), late])
      .catch((error: unknown) => console.error('Steady task space close', error))
      .finally(() => {
        closing = 'done'
        // Asked within this event, as without anything to close, Electron would leave it out.
        setImmediate(() => app.quit())
      })
  })
}
