import type { ListedRecord } from '@steady/task-sync'
import { noFilter } from '@steady/task-sync/list-filter'
import { projectColorToken } from '@steady/task-sync/project'
import { compareStructural, computed, makeObservable, type IComputedValue } from 'mobx'
import type { PhoneStore } from '@/modules/space'
import type { RowsPlace, ShownRows } from '@/modules/tasks'
import type { CalendarPlace } from './calendar-place'

type Rows = readonly ListedRecord[]
type Part = 'ofDay' | 'undated' | 'week' | 'all'

/** How many projects a day shows by their dots. */
const dotCount = 3
export type Dot = NonNullable<ReturnType<typeof projectColorToken>> | 'muted-foreground'

/**
 * The tasks of the calendar as its screen shows them. The space forgets them once another module is open: a
 * screen shown again keeps the places of what it had, and is `isStale`, until they are read anew.
 */
export class CalendarRows implements RowsPlace, ShownRows {
  readonly stores: PhoneStore
  /** Each row names its project: here no heading tells what a dot means. */
  readonly list = 'next7'
  readonly filter = noFilter
  private readonly place: CalendarPlace
  private readonly days = new Map<string, IComputedValue<{ count: number; dots: readonly Dot[] }>>()
  /** What each part had last. */
  private readonly last: Partial<Record<Part, Rows>> = {}
  private wasRead = false

  constructor(stores: PhoneStore, place: CalendarPlace) {
    this.stores = stores
    this.place = place
    makeObservable(this, {
      ...{ day: computed, isRead: computed, isStale: computed },
      ...{ ofDay: computed, undated: computed, week: computed, rows: computed, all: computed },
    })
  }

  get day() {
    const { tasks, today } = this.stores
    return tasks.rowsOf?.day ?? today
  }
  /** Whether the tasks are of the month on screen, and not still of the one before. */
  get isRead() {
    const { calendar, tasks, request } = this.stores
    // Another module that opens asks for no month: that turns nothing here.
    if (calendar.isRead && request.period) this.wasRead = !tasks.isTurning(request)
    return this.wasRead
  }
  /** Whether they are the ones of before another module was open. */
  get isStale() {
    return !this.stores.calendar.isRead && this.all !== null
  }

  // Null until they were read once.

  /** The tasks of the chosen day. */
  get ofDay() {
    return this.latest('ofDay', ({ calendar }) => calendar.rowsOn(this.place.day))
  }
  get undated() {
    return this.latest('undated', ({ calendar }) => calendar.undated)
  }
  get week() {
    return this.latest('week', ({ calendar }) => calendar.week)
  }
  /** Every row on screen. */
  get rows() {
    const { ofDay, undated, week } = this
    return ofDay && undated && week && [...ofDay, ...undated, ...week]
  }
  /** Every task of the month, also a done one that does not show: its details stay open. */
  get all() {
    return this.latest('all', ({ tasks }) => {
      const { planned, undated, week } = tasks.calendar!
      return [...planned, ...undated, ...week]
    })
  }
  private latest(part: Part, read: (stores: PhoneStore) => Rows): Rows | null {
    if (this.stores.calendar.isRead) this.last[part] = read(this.stores)
    return this.last[part] ?? null
  }

  /** What a day of the grid tells: how many tasks it shows and the colours of the first ones. */
  dayOf(day: string) {
    let own = this.days.get(day)
    if (!own) {
      own = computed(
        () => {
          const rows = this.stores.calendar.rowsOn(day)
          return { count: rows.length, dots: rows.slice(0, dotCount).map(this.dotOf) }
        },
        { equals: compareStructural },
      )
      this.days.set(day, own)
    }
    return own.get()
  }
  private readonly dotOf = ({ id }: ListedRecord): Dot =>
    projectColorToken(this.stores.tasks.occurrence(id)?.task.project?.color ?? null) ??
    'muted-foreground'
}
