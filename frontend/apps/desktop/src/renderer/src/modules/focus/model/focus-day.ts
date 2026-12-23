import { useEffect, useState } from 'react'
import {
  dayBounds,
  deviceTimeZone,
  focusDay,
  lastResults,
  type FocusDay,
} from '@steady/task-sync/focus-day'
import {
  watchPomodoroSettings,
  watchTimeResults,
  type PomodoroSettings,
  type TimeResult,
} from '@/shared/api'

type Watched = { scope: string; /** A new opening of the space reads it anew. */ opening: number }

/** «Итог дня» of `today` and «Последние записи», live; null until read, `failed` if they cannot be. */
export function useFocusDay({ scope, opening }: Watched, today: string) {
  const timeZone = deviceTimeZone() ?? 'UTC'
  const [day, setDay] = useState<FocusDay | null>(null)
  const [last, setLast] = useState<TimeResult[] | null>(null)
  // Each read tells only of itself.
  const [dayFailed, setDayFailed] = useState(false)
  const [lastFailed, setLastFailed] = useState(false)
  useEffect(
    () =>
      watchTimeResults(scope, dayBounds(today, timeZone), (results) => {
        setDayFailed(results === null)
        if (results) setDay(focusDay(results, today, timeZone))
      }),
    [scope, opening, today, timeZone],
  )
  useEffect(
    () =>
      watchTimeResults(scope, { limit: lastResults }, (results) => {
        setLastFailed(results === null)
        if (results) setLast(results)
      }),
    [scope, opening],
  )
  return { day, last, failed: dayFailed || lastFailed }
}

/** The settings of the next pomodoro with the count towards the long break; null until read. */
export function usePomodoroSettings({ scope, opening }: Watched) {
  const [settings, setSettings] = useState<PomodoroSettings | null>(null)
  useEffect(
    () => watchPomodoroSettings(scope, (read) => read && setSettings(read)),
    [scope, opening],
  )
  return settings
}
