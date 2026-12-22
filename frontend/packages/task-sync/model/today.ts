import { localDay } from './calendar-day.ts'

/**
 * The longest wait between two looks at the day. A change of the time zone has no event in a
 * web view or React Native, so a look at least once a minute finds it.
 */
const longestWait = 60_000

/**
 * Follows the current day of the device's local time zone and calls `onChange` with the new
 * one when it changes: at local midnight, within a minute of a change of the time zone, and at
 * once on `check()`, which the client calls after the device wakes up or the app comes back, as
 * timers do not run during sleep. Works with the timers of any JavaScript platform.
 */
export function followToday(
  onChange: (today: string) => void,
  /** The day the caller shows already; a different current one is reported at once. */
  shown?: string,
  /** Reads the current day where `Date` does not see a new time zone, as in Hermes. */
  currentDay: () => string = () => localDay(new Date()),
) {
  let today = shown ?? currentDay()
  let timer: ReturnType<typeof setTimeout> | undefined

  function check() {
    clearTimeout(timer)
    const now = new Date()
    const day = currentDay()
    if (day !== today) {
      today = day
      onChange(day)
    }
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    // A little past midnight, so the next look finds the new day.
    timer = setTimeout(check, Math.min(midnight.getTime() - now.getTime() + 50, longestWait))
  }

  check()
  return {
    /** The current local day, `YYYY-MM-DD`. */
    today: () => today,
    /** Looks at the day now, as after waking up. */
    check,
    stop: () => clearTimeout(timer),
  }
}
