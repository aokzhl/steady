import type { Session } from '@steady/stores'
import { sessionTime } from '@steady/task-sync/time-session'
import { useLayoutEffect, useState } from 'react'
import { AppState } from 'react-native'
import { steadyNow } from '@/shared/lib/steady-clock'

/**
 * How long ago, in ms, the space told a session, anew with each change of the time it shows; see
 * `sessionTime`. It goes by the clock the space counts by. The timers of an app in the background do not
 * run, so it catches up once the app is back. Whoever reads it is drawn each second: only the time itself.
 */
export function usePassedMs(session: Session): number {
  const [clock, setClock] = useState({ session, passed: 0 })
  // Before it is drawn: what appears, or is shown again, long after the space told the session.
  useLayoutEffect(() => {
    const { data, at } = session
    if (!data.running) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = () => {
      clearTimeout(timer)
      const passed = Math.max(0, steadyNow() - at)
      setClock({ session, passed })
      const { changesIn } = sessionTime(data, passed)
      // The end of a stage comes from the space.
      if (changesIn !== null) timer = setTimeout(tick, changesIn)
    }
    tick()
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') tick()
    })
    return () => {
      clearTimeout(timer)
      appState.remove()
    }
  }, [session])
  // What the space told last goes over what the clock counted from before.
  return clock.session === session ? clock.passed : 0
}
