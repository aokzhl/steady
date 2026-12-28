import type { ListedRecord } from '@steady/task-sync'
import { isInCalendar, monthOf } from '@steady/task-sync/calendar'
import { hasOpen } from '@steady/task-sync/subtask'
import { firstView } from '@steady/task-sync/view-state'
import { computed, makeObservable, type IComputedValue } from 'mobx'
import type { PlaceStore } from './place.ts'
import type { TasksStore } from './tasks.ts'

type Rows = readonly ListedRecord[]
/** The rows of each place: a day, `YYYY-MM-DD`, or one of the groups without a day. */
type Places = ReadonlyMap<string, Rows>

const none: Rows = []
const isSame = (before: Rows, next: Rows) =>
  before.length === next.length && next.every((row, at) => row === before[at])

/**
 * The tasks of the calendar by their days: one that is being moved, or marked, is where it will be at
 * once. Whoever shows a day follows the rows of that day alone.
 */
export class CalendarStore {
  private readonly tasks: TasksStore
  private readonly place: PlaceStore
  private readonly days = new Map<string, IComputedValue<Rows>>()

  constructor(tasks: TasksStore, place: PlaceStore) {
    this.tasks = tasks
    this.place = place
    makeObservable<this, 'showsCompleted' | 'planned' | 'places'>(this, {
      ...{ isRead: computed, showsCompleted: computed, planned: computed, places: computed },
      ...{ rows: computed, undated: computed({ equals: isSame }) },
      week: computed({ equals: isSame }),
    })
  }

  /** Whether there is anything to show, maybe still of the period before. */
  get isRead() {
    return this.tasks.calendar !== null
  }
  /** The tasks of a day. */
  rowsOn(day: string): Rows {
    let own = this.days.get(day)
    if (!own) {
      own = computed(() => this.places.get(day) ?? none, { equals: isSame })
      this.days.set(day, own)
    }
    return own.get()
  }
  /** «Без даты». */
  get undated() {
    return this.places.get('undated') ?? none
  }
  /** «На этой неделе · день не выбран». */
  get week() {
    return this.places.get('week') ?? none
  }
  /** Everything the calendar shows. */
  get rows(): Rows {
    return [...this.places.values()].flat()
  }
  /** Also a done task that does not show: it may be done elsewhere while it is dragged here. */
  find(id: string) {
    return this.all(this.tasks.calendar).find((row) => row.id === id) ?? null
  }
  /** How many tasks the days of a month have, and how many of them show. */
  countIn(month: string) {
    const days = [...this.planned].filter(([day]) => monthOf(day) === month)
    const shown = days.map(([day]) => this.rowsOn(day).length)
    return {
      all: days.reduce((sum, [, rows]) => sum + rows.length, 0),
      shown: shown.reduce((sum, count) => sum + count, 0),
    }
  }

  private get showsCompleted() {
    return (this.place.view ?? firstView).calendar.completed
  }
  /** The tasks of the days in their order, done ones too. */
  private get planned() {
    const { calendar } = this.tasks
    const days = new Map<string, ListedRecord[]>()
    for (const row of this.all(calendar)) {
      const day = this.occurrence(row).scheduledOn
      if (day !== null) days.set(day, [...(days.get(day) ?? []), row])
    }
    const time = (row: ListedRecord) => this.occurrence(row).plannedTime ?? 1440
    for (const rows of days.values()) rows.sort((a, b) => time(a) - time(b))
    return days
  }
  private get places(): Places {
    const places = new Map<string, Rows>()
    for (const [day, rows] of this.planned)
      places.set(
        day,
        rows.filter((row) => isInCalendar(this.marked(row), this.showsCompleted)),
      )
    const without = this.all(this.tasks.calendar).filter(
      (row) => this.occurrence(row).scheduledOn === null && hasOpen(this.marked(row)),
    )
    places.set(
      'undated',
      without.filter((row) => !this.occurrence(row).series),
    )
    places.set(
      'week',
      without.filter((row) => this.occurrence(row).series),
    )
    return places
  }

  private all(calendar: TasksStore['calendar']): Rows {
    return calendar ? [...calendar.planned, ...calendar.undated, ...calendar.week] : none
  }
  private occurrence({ id }: ListedRecord) {
    return this.tasks.occurrence(id)!
  }
  /** The marks of a task and of its subtasks. */
  private marked(row: ListedRecord) {
    const { completed, skipped, series } = this.occurrence(row)
    const children = row.children.map((child) => this.occurrence(child))
    return { completed, skipped, series, children }
  }
}
