import { useEffect, useState } from 'react'
import { sessionTime } from '@steady/task-sync/time-session'
import type { ShownSession } from '../model/session'

/**
 * How long ago a session was told, in ms, anew as the time it shows changes. The clock is read then, so a
 * late tick loses nothing.
 */
export function useTicking({ session, at }: ShownSession): number {
  // Before the moment the session was told nothing is added to its time.
  const [now, setNow] = useState(() => performance.now())
  // A window that is away shows nothing, and tells the time anew as it comes back.
  useEffect(() => {
    const back = () => document.hidden || setNow(performance.now())
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [])
  useEffect(() => {
    if (document.hidden) return
    const { changesIn } = sessionTime(session, performance.now() - at)
    if (changesIn === null) return
    const timer = setTimeout(() => setNow(performance.now()), changesIn)
    return () => clearTimeout(timer)
  }, [session, at, now])
  return now - at
}

/**
 * The time of a session as «мм:сс»: the work of the stopwatch, what is left of the stage of a pomodoro. It
 * alone renders each second.
 */
export function SessionTime({ shown, className }: { shown: ShownSession; className?: string }) {
  const passed = useTicking(shown)
  return (
    <span
      role="timer"
      aria-label={shown.session.pomodoro ? 'Осталось времени' : 'Прошло времени'}
      className={className}
    >
      {sessionTime(shown.session, passed).text}
    </span>
  )
}
