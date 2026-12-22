import { useEffect, useState } from 'react'
import { followToday, localDay } from '@steady/task-sync/task-list'
import { onSystemResumed } from '@/shared/api'

/**
 * The current day of the Mac's time zone, `YYYY-MM-DD`. It moves on at midnight, within a
 * minute of a change of the time zone and at once after the Mac wakes up, so the lists are
 * watched anew for the new day without a restart.
 */
export function useToday() {
  const [today, setToday] = useState(() => localDay(new Date()))
  useEffect(() => {
    // The day may have changed since it was shown: the clock reports it at once.
    const clock = followToday(setToday, today)
    const stopResumed = onSystemResumed(clock.check)
    return () => {
      stopResumed()
      clock.stop()
    }
  }, [today])
  return today
}
