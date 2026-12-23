import { useEffect, useState } from 'react'
import { sessionTime } from '@steady/task-sync/time-session'
import type { ShownSession } from '../model/session'

/**
 * The time of a session as «мм:сс»: the work of the stopwatch, what is left of the stage of a pomodoro. It
 * alone renders each second, and reads the clock then, so a late tick loses nothing.
 */
export function SessionTime({ shown, className }: { shown: ShownSession; className?: string }) {
  const { session, at } = shown
  // Before the moment the session was told nothing is added to its time.
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    const { changesIn } = sessionTime(session, performance.now() - at)
    if (changesIn === null) return
    const timer = setTimeout(() => setNow(performance.now()), changesIn)
    return () => clearTimeout(timer)
  }, [session, at, now])
  return (
    <span
      role="timer"
      aria-label={session.pomodoro ? 'Осталось времени' : 'Прошло времени'}
      className={className}
    >
      {sessionTime(session, now - at).text}
    </span>
  )
}
