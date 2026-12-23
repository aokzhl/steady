import { useEffect, useState } from 'react'
import { clockText } from '@steady/task-sync/time-session'
import { elapsedMs, untilNextSecond, type ShownSession } from '../model/elapsed'

/**
 * The time of work of a session as «мм:сс». It alone renders each second, and reads the clock then, so a
 * late tick loses nothing.
 */
export function SessionTime({ shown, className }: { shown: ShownSession; className?: string }) {
  // Before the moment the session was told nothing is added to its time.
  const [now, setNow] = useState(() => performance.now())
  const { running } = shown.session
  useEffect(() => {
    if (!running) return
    const timer = setTimeout(
      () => setNow(performance.now()),
      untilNextSecond(elapsedMs(shown, performance.now())),
    )
    return () => clearTimeout(timer)
  }, [running, shown, now])
  return (
    <span role="timer" aria-label="Прошло времени" className={className}>
      {clockText(elapsedMs(shown, now))}
    </span>
  )
}
