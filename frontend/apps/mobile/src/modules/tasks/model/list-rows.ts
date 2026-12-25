import type { ListedRecord, TaskListItem } from '@steady/task-sync'
import { foundCount, listSections, type TaskListSection } from '@steady/task-sync/task-list'
import { firstView } from '@steady/task-sync/view-state'
import { compareStructural, computed, makeObservable, observableRef, runInAction } from 'mobx'
import type { OpenSpace } from './open-space'

/** A group of the list with the places of its tasks; a task itself is read by its row alone. */
export type ListSection = Omit<TaskListSection, 'items'> & { rows: readonly ListedRecord[] }

const noSections: readonly ListSection[] = []

/** The open list in its groups. A change of one task gives anew only the groups that tell of it. */
export class ListRows {
  readonly space: OpenSpace
  /** The groups the user folded, by their keys. */
  private folded: readonly string[] = []
  /** The last sections, which stay the same objects while they say the same. */
  private last = noSections

  constructor(space: OpenSpace) {
    this.space = space
    makeObservable<this, 'folded' | 'items'>(this, {
      folded: observableRef,
      ...{ rows: computed, items: computed, day: computed, list: computed },
      ...{ sections: computed, found: computed, isNarrowing: computed },
    })
  }

  get list() {
    return this.space.stores.place.view?.list ?? firstView.list
  }
  /** The rows of the list; null until they are read. The ones of another list are not shown meanwhile. */
  get rows() {
    const { tasks, request } = this.space.stores
    return tasks.hasRowsOf(request) ? tasks.rows : null
  }
  /**
   * Whether the rows are still of the previous filter: as after midnight, they stay those they were read
   * for until the new ones arrive.
   */
  get isNarrowing() {
    const { tasks, request } = this.space.stores
    return tasks.isNarrowing(request)
  }
  /** The day the rows are of. */
  get day() {
    const { tasks, today } = this.space.stores
    return (this.rows && tasks.rowsOf?.day) ?? today
  }
  private get items(): TaskListItem[] | null {
    return this.rows && this.space.stores.tasks.items
  }
  /** How many tasks the list found; null until it is read. */
  get found() {
    return this.items && foundCount(this.items)
  }

  get sections(): readonly ListSection[] {
    const { rows, items, last } = this
    if (!rows || !items) return (this.last = noSections)
    const byId = new Map(rows.map((row) => [row.id, row]))
    const known = new Map(last.map((section) => [section.key, section]))
    const next = listSections(this.list, items).map(({ items, ...section }) => {
      const own = { ...section, rows: items.map(({ id }) => byId.get(id)!) }
      const same = known.get(section.key)
      return same && compareStructural(same, own) ? same : own
    })
    const isSame = next.length === last.length && next.every((each, at) => each === last[at])
    return (this.last = isSame ? last : next)
  }
  /** The group with the task or the subtask `id`, by its key. */
  sectionOf(id: string | null) {
    if (id === null) return undefined
    return this.sections.find(({ rows }) =>
      rows.some((row) => row.id === id || row.children.some((child) => child.id === id)),
    )?.key
  }

  isFolded(section: string) {
    return this.folded.includes(section)
  }
  readonly toggle = (section: string) => {
    const others = this.folded.filter((key) => key !== section)
    runInAction(
      () => (this.folded = others.length < this.folded.length ? others : [...others, section]),
    )
  }
  unfold(section: string) {
    if (this.isFolded(section)) this.toggle(section)
  }
}
