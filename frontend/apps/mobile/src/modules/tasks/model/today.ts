import { useEffect, useState } from 'react'
import { AppState } from 'react-native'
import { followToday, localDay } from '@steady/task-sync/task-list'

/**
 * The current day of the phone's time zone, `YYYY-MM-DD`. It moves on at midnight, within a
 * minute of a change of the time zone and at once when the app comes back from the background,
 * where its timers do not run, so the lists are watched anew for the new day.
 */
export function useToday() {
  const [today, setToday] = useState(() => localDay(new Date()))
  useEffect(() => {
    // The day may have changed since it was shown: the clock reports it at once.
    const clock = followToday(setToday, today)
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') clock.check()
    })
    return () => {
      appState.remove()
      clock.stop()
    }
  }, [today])
  return today
}
