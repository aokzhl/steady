import type {
  CalendarView,
  ListContext,
  ListFilter,
  ReportPlace,
  SessionTool,
  TaskSpace,
  ViewModule,
  ViewState,
} from '@steady/task-sync'
import { openedFilter } from '@steady/task-sync/list-filter'
import { withExpanded } from '@steady/task-sync/subtask'
import { listKey } from '@steady/task-sync/task-list'
import { noReportFilter } from '@steady/task-sync/time-report'
import { firstView } from '@steady/task-sync/view-state'
import { makeAutoObservable, observableRef, runInAction } from 'mobx'

export type PlaceApi = Pick<TaskSpace, 'readViewState' | 'saveViewState'>

/**
 * Where the user is in the space: the module, the list, the selected task and the rest of `ViewState`. The
 * kept place is read once; from then on it moves only with the user, and each move is saved at once. A
 * place that cannot be read or saved does not get in the way: the first one shows, and what was not saved
 * goes along with the next move or `restore`.
 */
export class PlaceStore {
  private stored: ViewState | null = null
  /** What the user changed since, over the stored place whenever that is read. */
  private changed: Partial<ViewState> = {}
  private isOpen = false
  /** Counts the choices of a list and of a module; each one leaves the details for it. */
  visit = 0
  private readonly api: PlaceApi
  private reading: Promise<void> | null = null

  /** `known` is the place to begin at without reading it, as where none is kept. */
  constructor(api: PlaceApi, known: ViewState | null = null) {
    this.api = api
    this.stored = known
    this.isOpen = known !== null
    makeAutoObservable<this, 'api' | 'reading' | 'stored' | 'changed'>(
      this,
      { api: false, reading: false, stored: observableRef, changed: observableRef },
      { autoBind: true },
    )
  }

  /** The place to show; null until it was read, or could not be. */
  get view(): ViewState | null {
    return this.isOpen ? { ...firstView, ...this.stored, ...this.changed } : null
  }
  // For whoever shows only that: the whole place is another one after every move.
  get list() {
    return (this.view ?? firstView).list
  }
  /** As the user chose it, also what does not work in the list. */
  get filter() {
    return (this.view ?? firstView).filter
  }
  /** Whether the kept place was read, so `view` is not a stand-in for it. */
  get isKnown() {
    return this.stored !== null
  }
  private get shown() {
    return this.view ?? { ...firstView, ...this.changed }
  }

  /** Reads the kept place if it is not known yet, and saves what the user changed. */
  async restore() {
    const going = this.reading
    // One that began before the file was opened anew fails with the closed one.
    if (going) await going
    if (this.stored === null)
      await (this.reading ??= this.read().finally(() => (this.reading = null)))
    if (this.stored === null || Object.keys(this.changed).length === 0) return
    // Every save has all the changes, so one after a failed save repeats what that one lost.
    await this.api.saveViewState(this.changed).catch(() => {})
  }
  private async read() {
    // The list tells that the file cannot be read.
    const stored = await this.api.readViewState().catch(() => null)
    runInAction(() => {
      this.stored = stored
      this.isOpen = true
    })
  }

  /** Changes the named parts of the place. */
  move(change: Partial<ViewState>) {
    this.changed = { ...this.changed, ...change }
    void this.restore()
  }

  openModule(module: ViewModule) {
    this.visit += 1
    this.move({ module })
  }
  /** Opens a list in the module of the tasks, with `occurrence` selected if one is given. */
  openList(list: ListContext, occurrence?: string) {
    const { list: open, filter } = this.shown
    // The same list stays the same object.
    const next = listKey(list) === listKey(open) ? open : list
    this.visit += 1
    this.move({
      ...{ module: 'tasks', list: next, filter: openedFilter(next, filter) },
      ...(occurrence === undefined ? {} : { occurrence }),
    })
  }
  narrow(filter: ListFilter) {
    this.move({ filter })
  }
  select(occurrence: string | null) {
    if (occurrence !== this.shown.occurrence) this.move({ occurrence })
  }
  /** Shows the subtasks of a task under it, or folds them. */
  expand(task: string, isShown: boolean) {
    const { expanded } = this.shown
    const next = withExpanded(expanded, task, isShown)
    if (next !== expanded) this.move({ expanded: next })
  }
  toggleSidebar() {
    this.move({ sidebarHidden: !this.shown.sidebarHidden })
  }
  showDetails(isShown: boolean) {
    if (this.shown.detailsHidden === isShown) this.move({ detailsHidden: !isShown })
  }
  moveCalendar(change: Partial<CalendarView>) {
    this.move({ calendar: { ...this.shown.calendar, ...change } })
  }
  chooseTool(focusTool: SessionTool) {
    this.move({ focusTool })
  }
  moveReport(change: Partial<ReportPlace>) {
    this.move({ report: { ...this.shown.report, ...change } })
  }
  /** Opens «Хронология» of today. */
  openTimeline() {
    const today = { period: 'day', day: null, view: 'timeline' } as const
    this.visit += 1
    this.move({ module: 'report', report: { ...this.shown.report, ...noReportFilter, ...today } })
  }
  /** Opens «Отчёт» with the tasks of a project in this week. */
  openProjectReport(project: string) {
    const week = { period: 'week', day: null, view: 'summary', group: 'tasks' } as const
    this.visit += 1
    this.move({ module: 'report', report: { ...noReportFilter, ...week, project } })
  }
}
