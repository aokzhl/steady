import type { ListContext, ListFilter, SpaceRequest, SpaceSnapshot } from '@steady/task-sync'
import { monthDays, shownMonth } from '@steady/task-sync/calendar'
import { filterKey, noFilter } from '@steady/task-sync/list-filter'
import { listKey } from '@steady/task-sync/task-list'
import { action, computedStruct, makeObservable, observable, observableRef, reaction } from 'mobx'
import { CalendarStore } from './calendar.ts'
import { FocusStore, type FocusApi, type FocusPorts } from './focus.ts'
import { LabelsStore, type LabelsApi } from './labels.ts'
import { PlaceStore, type PlaceApi } from './place.ts'
import { ProfileStore, type ProfileApi } from './profile.ts'
import { ProjectsStore, type ProjectsApi } from './projects.ts'
import { TasksStore, type TasksApi } from './tasks.ts'

/**
 * What a space tells of the open screens: a whole snapshot, or, while a client still reads the tasks by
 * itself, only the parts it has moved here. The parts of the tasks come together or not at all.
 */
export type SpaceUpdate =
  | SpaceSnapshot
  | (Partial<Pick<SpaceSnapshot, 'projects' | 'labels'>> & { tasks?: never })

/** What the stores ask of a space. Each client gives its own, and a test a fake one. */
export type SpaceApi = {
  /** Follows what `request` names. Null tells that the space cannot be read. */
  watch(request: SpaceRequest, listener: (update: SpaceUpdate | null) => void): () => void
  projects: ProjectsApi
  labels: LabelsApi
  tasks: TasksApi
  focus: FocusApi
  profile: ProfileApi
  place: PlaceApi
}

/** What differs from client to client besides the data. */
export type SpacePorts = FocusPorts & {
  /** Counts what is typed as input that is not saved, see `NameKeeperPorts.hold`; `of` is whose name it is. */
  hold: (save: () => Promise<boolean>, of: 'project' | 'label') => () => void
  /** What to tell next to a name whose project was deleted while it was typed. */
  projectGone: string
  /** The current local day, `YYYY-MM-DD`; the client tells the next ones with `setToday`. */
  today: string
  /** Whether the open list is followed under another module too, where the user comes back to it as it was. */
  keepsList?: boolean
}

/** What «Фокус» offers to start with. */
const openTasks = { list: 'all', filter: noFilter } as const
/** How many done tasks a list shows at first, and adds as its end is reached. */
const partOfDone = 100

/** Everything the screens share of one space, the guest's or an account's. Another space has another store. */
export class SpaceStore<Place extends string = string> {
  readonly projects: ProjectsStore<Place>
  readonly labels: LabelsStore<Place>
  readonly tasks: TasksStore
  readonly calendar: CalendarStore
  readonly focus: FocusStore
  readonly profile: ProfileStore
  readonly place: PlaceStore
  today: string
  /**
   * The occurrence whose details show, if it is another one than the place has: the list may show its first
   * task instead of one it does not have. Undefined until a client tells it.
   */
  private opened: string | null | undefined = undefined
  /** How many done tasks to show, once the user has reached the end of the list, for `partKey`. */
  private part: { of: string; most: number } | null = null
  /** Whether the space could not be read the last time. */
  isUnreadable = false
  private readonly api: SpaceApi
  private readonly keepsList: boolean

  constructor(api: SpaceApi, ports: SpacePorts) {
    this.api = api
    this.keepsList = ports.keepsList ?? false
    this.today = ports.today
    this.projects = new ProjectsStore(api.projects, ports)
    this.labels = new LabelsStore(api.labels, ports)
    this.tasks = new TasksStore(api.tasks, this)
    this.focus = new FocusStore(api.focus, ports)
    this.profile = new ProfileStore(api.profile)
    this.place = new PlaceStore(api.place)
    this.calendar = new CalendarStore(this.tasks, this.place)
    makeObservable<this, 'receive' | 'opened' | 'part'>(this, {
      today: observable,
      opened: observable,
      part: observableRef,
      showMore: action,
      showDetailsOf: action,
      isUnreadable: observable,
      request: computedStruct,
      setToday: action,
      receive: action,
    })
  }

  /** «Фокус» offers every open task, whatever list was left; a client that keeps the list reads them apart. */
  private get offersTasks() {
    return this.place.view?.module === 'focus' && !this.keepsList
  }
  /** What the open screens show: another one is followed anew. */
  get request(): SpaceRequest {
    const { today } = this
    const { view } = this.place
    if (view === null) return { today, list: null, period: null, occurrence: null }
    const { module, list, filter, occurrence, calendar } = view
    const isListed = module === 'tasks' || this.keepsList
    const shown = this.offersTasks ? openTasks : isListed ? { list, filter } : null
    const days = module === 'calendar' ? monthDays(shownMonth(calendar, today)) : null
    return {
      today,
      list: shown && { ...shown, most: this.mostOf(shown) },
      period: days && { from: days[0]!, through: days.at(-1)! },
      occurrence: this.opened === undefined ? occurrence : this.opened,
    }
  }

  /** The end of the open list was reached: reads its older done tasks too, if there are any. */
  showMore() {
    const { list } = this.request
    const { rows, hasMore } = this.tasks
    if (!list || !rows || !hasMore || !this.tasks.hasRowsOf(this.request)) return
    // The rows are still of the previous filter.
    if (this.tasks.isNarrowing(this.request)) return
    this.part = { of: this.partKey(list), most: rows.length + partOfDone }
  }
  private mostOf(open: { list: ListContext; filter: ListFilter }) {
    return this.part?.of === this.partKey(open) ? this.part.most : partOfDone
  }
  /** Another list or filter begins from the last marked one; from another module the user comes back to these. */
  private partKey({ list, filter }: { list: ListContext; filter: ListFilter }) {
    return [listKey(list), filterKey(filter)].join(' ')
  }

  /** Reads the details of an occurrence, or of none. */
  showDetailsOf(occurrence: string | null) {
    this.opened = occurrence
  }

  setToday(today: string) {
    this.today = today
  }

  /**
   * Follows the records of the open screens until the returned stop is called; a file opened anew is
   * watched anew. The session, the profile and the place are followed apart, by whoever shows them.
   */
  watch() {
    let unwatch = () => {}
    let wereForFocus = false
    const stop = reaction(
      () => this.request,
      (request) => {
        unwatch()
        const areForFocus = this.offersTasks
        // «Все задачи» may be the open list too, with a filter that these rows do not know.
        if (areForFocus !== wereForFocus) this.tasks.forgetRows()
        wereForFocus = areForFocus
        unwatch = this.api.watch(request, (update) => this.receive(update, request))
      },
      { fireImmediately: true },
    )
    return () => {
      stop()
      unwatch()
    }
  }

  private receive(update: SpaceUpdate | null, request: SpaceRequest) {
    this.isUnreadable = update === null
    if (!update) return
    // The relations first: the tasks refer to them.
    if (update.projects) this.projects.receive(update.projects)
    if (update.labels) this.labels.receive(update.labels)
    if (update.tasks) this.tasks.receive(update, request)
  }

  /** Gives up what is typed with the space. */
  end() {
    this.projects.names.end()
    this.labels.names.end()
  }
}
