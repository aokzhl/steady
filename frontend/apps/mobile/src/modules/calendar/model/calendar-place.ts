import type { CalendarGroup, CalendarView } from '@steady/task-sync'
import { monthOf, shiftMonth } from '@steady/task-sync/calendar'
import { addDays } from '@steady/task-sync/task-list'
import { firstView } from '@steady/task-sync/view-state'
import { computed, makeObservable } from 'mobx'
import type { PhoneStore } from '@/modules/space'

/** The day of `month` with the same number as `day`, or its last one without such: 28 February for 31 January. */
function dayInMonth(day: string, month: string): string {
  const last = addDays(shiftMonth(month, 1) + '-01', -1)
  const same = month + day.slice(7)
  return same < last ? same : last
}

/**
 * Where the user is in the calendar: the chosen day, whose month is on screen, what shows and what is
 * folded. Today is kept as no day, so at midnight and after a restart the calendar goes along with it.
 */
export class CalendarPlace {
  private readonly stores: Pick<PhoneStore, 'place' | 'today'>
  /** The day the arrows began from, which a shorter month does not change, and where they are now. */
  private turning: { from: string; at: string } | null = null

  constructor(stores: Pick<PhoneStore, 'place' | 'today'>) {
    this.stores = stores
    makeObservable(this, {
      ...{ day: computed, month: computed, showsCompleted: computed },
    })
  }

  private get view(): CalendarView {
    return (this.stores.place.view ?? firstView).calendar
  }
  get day() {
    return this.view.day ?? this.stores.today
  }
  /** The month on screen, `YYYY-MM`. */
  get month() {
    return monthOf(this.day)
  }
  /** «Показывать выполненные». */
  get showsCompleted() {
    return this.view.completed
  }
  isFolded(group: CalendarGroup) {
    return this.view.folded.includes(group)
  }

  /** Chooses a day; one of another month shows that month. */
  readonly choose = (day: string) => {
    this.turning = null
    this.show(day)
  }
  /**
   * Goes to the month `count` months later, or before for a negative count, and keeps the day: from
   * 31 December to 28 February and on to 31 March. The day it came to.
   */
  readonly turn = (count: number) => {
    const { day, month, turning } = this
    const from = turning?.at === day ? turning.from : day
    const next = dayInMonth(from, shiftMonth(month, count))
    this.turning = { from, at: next }
    this.show(next)
    return next
  }
  readonly showCompleted = (completed: boolean) => this.stores.place.moveCalendar({ completed })
  readonly fold = (group: CalendarGroup, isFolded: boolean) => {
    const others = this.view.folded.filter((each) => each !== group)
    this.stores.place.moveCalendar({ folded: isFolded ? [...others, group] : others })
  }

  private show(day: string) {
    this.stores.place.moveCalendar(
      day === this.stores.today ? { month: null, day: null } : { month: monthOf(day), day },
    )
  }
}
