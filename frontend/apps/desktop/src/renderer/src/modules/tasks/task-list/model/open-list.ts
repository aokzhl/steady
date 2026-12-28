import type { SpaceStore } from '@steady/stores'
import { workingFilter } from '@steady/task-sync/list-filter'
import {
  foundCount,
  listProject,
  listSections,
  quickAddDay,
  quickAddLabels,
  quickAddProject,
} from '@steady/task-sync/task-list'
import { firstView } from '@steady/task-sync/view-state'
import {
  compareStructural,
  computed,
  computedStruct,
  makeObservable,
  observable,
  runInAction,
} from 'mobx'
import type { ListedRecord, ListFilter, TaskOccurrence, TaskProject } from '@/shared/api'
import type { WindowApi } from '../../commons/api/window-api'
import { QuickAddStore } from './quick-add'
import type { SelectionStore } from '../../commons/model/selection'
import { ShownRows } from '../../commons/model/shown-rows'

type OpenListProps = {
  stores: SpaceStore
  api: Pick<WindowApi, 'createTask'>
  selection: SelectionStore
  /** Runs what leaves the selected task once an edit of its title is saved. */
  afterTitle: (go: () => void) => void
  /** Prepares to tell that a task was added where the user is as they press Enter. */
  onAdd: () => (task: TaskOccurrence) => void
}

/** A group of the list with its rows; see `listSections`. */
export type ListSection = {
  key: string
  title: string | null
  project: TaskProject | null
  open: number
  rows: readonly ListedRecord[]
}

const isSameSections = (before: readonly ListSection[], next: readonly ListSection[]) =>
  before.length === next.length &&
  next.every(({ rows, ...section }, at) => {
    const { rows: rowsBefore, ...sectionBefore } = before[at]!
    return (
      compareStructural(sectionBefore, section) &&
      rows.length === rowsBefore.length &&
      rows.every((row, index) => row === rowsBefore[index])
    )
  })

/** The open list of the module of the tasks: its rows, what narrows it and its quick add line. */
export class OpenList {
  readonly shown: ShownRows
  readonly quickAdd: QuickAddStore
  private readonly parts: OpenListProps
  /** The visit the user took the label of the list from the quick add line in. */
  private unlabelledVisit: number | null = null

  constructor(parts: OpenListProps) {
    this.parts = parts
    const { stores, api, selection, onAdd } = parts
    this.shown = new ShownRows({
      ...{ tasks: stores.tasks, selection },
      rows: () => this.rows,
      expanded: () => this.view.expanded,
    })
    this.quickAdd = new QuickAddStore({
      create: api.createTask,
      given: () => {
        const { list } = this.view
        return {
          day: quickAddDay(list, stores.today),
          project: quickAddProject(list),
          labels: this.quickLabel ? [this.quickLabel.id] : [],
        }
      },
      onAdd,
    })
    makeObservable<this, 'unlabelledVisit'>(this, {
      ...{ rows: computed, sections: computed({ equals: isSameSections }), count: computed },
      ...{ isNarrowing: computed, isUnreadable: computed, rowsOf: computed, day: computed },
      ...{ project: computed, filter: computedStruct },
      ...{ unlabelledVisit: observable, quickLabel: computed },
    })
  }

  private get view() {
    return this.parts.stores.place.view ?? firstView
  }

  /**
   * The rows; null until they are read, and while another module than the tasks is open. The ones of another
   * list are not shown while the new ones are read.
   */
  get rows() {
    const { tasks, request } = this.parts.stores
    // «Фокус» has rows of its own.
    return this.view.module === 'tasks' && tasks.hasRowsOf(request) ? tasks.rows : null
  }
  /** The rows in the groups of the list. */
  get sections(): readonly ListSection[] {
    const { rows } = this
    if (!rows) return []
    const { tasks } = this.parts.stores
    const byId = new Map(rows.map((row) => [row.id, row]))
    return listSections(
      this.view.list,
      rows.map((row) => tasks.itemOf(row)),
    ).map(({ items, ...section }) => ({ ...section, rows: items.map(({ id }) => byId.get(id)!) }))
  }
  /** How many tasks were found; null while it is not known. */
  get count() {
    return this.isUnreadable || !this.rows ? null : foundCount(this.rows)
  }
  /** Whether the rows are still of the previous filter, while the ones of this one are read. */
  get isNarrowing() {
    const { tasks, request } = this.parts.stores
    return this.rows !== null && tasks.isNarrowing(request)
  }
  get isUnreadable() {
    return this.parts.stores.isUnreadable && this.view.module === 'tasks'
  }
  /** Which list, filter and day the rows are of, as a key. */
  get rowsOf() {
    const { rowsOf } = this.parts.stores.tasks
    return this.rows && rowsOf ? [rowsOf.list, rowsOf.filter, rowsOf.day].join(' ') : ''
  }
  /** The day the rows were read for, which their days read relative to. */
  get day() {
    const { tasks, today } = this.parts.stores
    return (this.rows && tasks.rowsOf?.day) || today
  }

  /** The project whose list is open; null for a shared list, or until it is known. */
  get project() {
    return this.parts.stores.projects.find(listProject(this.view.list))
  }
  /** What narrows it, as far as it works there. */
  get filter(): ListFilter {
    const { filter, list } = this.view
    const { all } = this.parts.stores.labels
    return all ? workingFilter(filter, list, all, this.project) : filter
  }
  readonly narrow = (filter: ListFilter) =>
    this.parts.afterTitle(() => {
      this.parts.selection.choose(null)
      this.parts.stores.place.narrow(filter)
    })

  /** The label of the list, which the quick add line gives until the user takes it away for this visit. */
  get quickLabel() {
    const { place, labels } = this.parts.stores
    if (this.unlabelledVisit === place.visit) return null
    return labels.find(quickAddLabels(this.view.list)[0] ?? null)
  }
  readonly withoutLabel = () =>
    runInAction(() => (this.unlabelledVisit = this.parts.stores.place.visit))
}
