import type { CalendarGroup, CalendarView, ViewState } from '@steady/task-sync'
import { monthOf, shiftMonth } from '@steady/task-sync/calendar'
import { addDays } from '@steady/task-sync/task-list'
import { firstView } from '@steady/task-sync/view-state'
import { useEffect, useRef } from 'react'
import { useLastPlace } from '@/modules/task-space'

type Place = Pick<ViewState, 'calendar'>

const placeOf = ({ calendar }: ViewState): Place => ({ calendar })
const first = placeOf(firstView)

/** The same day of another month, or its last one if it has no such day: from 31 January to 28 February. */
export function dayInMonth(day: string, month: string): string {
  const last = addDays(shiftMonth(month, 1) + '-01', -1)
  const same = month + day.slice(7)
  return same < last ? same : last
}

/**
 * Where the user is in the calendar of `owner`, kept as `useLastPlace` does: the chosen day, whose
 * month is on screen, what shows and what is folded. Null until it is read. Today is kept as no day, so
 * at midnight and after a restart the calendar goes along with it.
 */
export function useCalendarPlace(owner: string, today: string, opening: number) {
  const { place, keep, restore } = useLastPlace(owner, placeOf, first)
  // The file could not be read before it was opened anew.
  useEffect(() => void restore(), [restore, opening])
  // A task may be written after its sheet was closed and something else was chosen.
  const latest = useRef(place)
  useEffect(() => {
    latest.current = place
  }, [place])
  if (place === null) return null
  const { calendar } = place
  const day = calendar.day ?? today
  const month = monthOf(day)
  const change = (next: Partial<CalendarView>) => {
    const changed = { calendar: { ...(latest.current ?? place).calendar, ...next } }
    latest.current = changed
    keep(changed)
  }
  const choose = (next: string) =>
    change(next === today ? { month: null, day: null } : { month: monthOf(next), day: next })
  return {
    day,
    month,
    completed: calendar.completed,
    folded: calendar.folded,
    /** Chooses a day; one of another month shows that month. */
    choose,
    /** Goes to the month `count` months later, or before for a negative count, and keeps the day. */
    turn(count: number) {
      const next = dayInMonth(day, shiftMonth(month, count))
      choose(next)
      return next
    },
    showCompleted: (completed: boolean) => change({ completed }),
    fold(group: CalendarGroup, folded: boolean) {
      const others = calendar.folded.filter((each) => each !== group)
      change({ folded: folded ? [...others, group] : others })
    },
  }
}
