import { useEffect, useState } from 'react'
import { AppState } from 'react-native'
import { followToday } from '@steady/task-sync/task-list'

/**
 * The current day of the phone, `YYYY-MM-DD`, as the Swedish locale writes it. Hermes keeps the
 * time zone it started with for the fields of a Date, as `localDay` reads them, and only the
 * locale functions see a new zone.
 */
const currentDay = () => new Date().toLocaleDateString('sv-SE')

/**
 * The current day of the phone's time zone, `YYYY-MM-DD`. It moves on at midnight, within a
 * minute of a change of the time zone and at once when the app comes back from the background,
 * where its timers do not run, so the lists are watched anew for the new day.
 */
export function useToday() {
  const [today, setToday] = useState(currentDay)
  useEffect(() => {
    const look = () => setToday(currentDay())
    const clock = followToday(look)
    const zone = setInterval(look, 60_000)
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') look()
    })
    return () => {
      appState.remove()
      clearInterval(zone)
      clock.stop()
    }
  }, [])
  return today
}
