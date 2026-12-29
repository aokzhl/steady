import { OpenedTask, type Label, type SpaceStore } from '@steady/stores'
import type { Seen } from '@steady/stores/assistant-api'
import { taskReference } from '@steady/task-sync/asked-tasks'
import { noFilter } from '@steady/task-sync/list-filter'
import { takesTasks } from '@steady/task-sync/project'
import { pathLabel, withExpanded } from '@steady/task-sync/subtask'
import { newDraft } from '@steady/task-sync/task-draft'
import {
  asListItem,
  filterAfterAdding,
  isDeleted,
  listAfterAdding,
  listHeading,
  listKey,
  listLabel,
  listProject,
} from '@steady/task-sync/task-list'
import { homeOf } from '@steady/task-sync/task-search'
import { firstView } from '@steady/task-sync/view-state'
import { action, computedStruct, makeObservable, observable, reaction, runInAction } from 'mobx'
import { SidePanel } from '@/modules/side-panel'
import type { SearchResult, TaskListItem, TaskOccurrence } from '@/shared/api'
import { holdUnsavedInput } from '@/shared/lib/unsaved-input'
import type { WindowApi } from '../commons/api/window-api'
import { moduleNames } from '../commons/model/module-names'
import { DetailsStore } from '../task-details'
import { NewTaskStore } from '../new-task'
import { NoticeStore } from '@/shared/ui/notice'
import { OpenList, TaskRows } from '../task-list'
import { SelectionStore } from '../commons/model/selection'
import { SpaceOpening } from '../commons/model/space-opening'
import { StopQuestion } from '../commons/model/stop-question'
import { TaskCommands } from '../commons/model/task-commands'
import { TimeTools } from '../commons/model/time-tools'

type OpenSpaceProps = {
  /** The scope of the account context. */
  scope: string
  stores: SpaceStore
  api: WindowApi
  hold?: typeof holdUnsavedInput
}

/**
 * The open space of the window. The records and the place are of the stores, and each part of the screen
 * has a store of its own; here is what they do to each other: which task is selected after a choice, a
 * creation or a search, and where the focus goes. One for the space: it never changes, and what reads it
 * is an `observer`.
 */
export class OpenSpace {
  readonly stores: SpaceStore
  /** What the last command did, with its undo. */
  readonly notice = new NoticeStore()
  readonly stopping = new StopQuestion()
  readonly opening: SpaceOpening
  readonly selection: SelectionStore
  readonly list: OpenList
  readonly rows: TaskRows
  readonly details: DetailsStore
  readonly commands: TaskCommands
  readonly newTask: NewTaskStore
  readonly tools: TimeTools
  /** The details and the Assistant share it. */
  readonly panel = new SidePanel()
  /** The occurrence whose details open once it is selected; null without one. */
  found: string | null = null
  /** Counts the requests to move the focus to the list, once it is there. */
  listFocus = 0
  private readonly api: WindowApi

  constructor({ scope, stores, api, hold = holdUnsavedInput }: OpenSpaceProps) {
    this.stores = stores
    this.api = api
    const { tasks } = stores
    const { notice } = this
    // The parts know of each other only what they are given; what is read later is not there yet.
    const listed = () => this.list
    const isEditing = () => this.details.title.isEditing
    this.opening = new SpaceOpening({ scope, stores, api })
    this.selection = new SelectionStore(
      {
        get occurrence() {
          return stores.place.view?.occurrence ?? null
        },
        get rows() {
          return listed().rows
        },
        get isEditing() {
          return isEditing()
        },
        get isNarrowing() {
          return listed().isNarrowing
        },
      },
      tasks,
    )
    const { selection } = this
    this.list = new OpenList({
      ...{ stores, api, selection, afterTitle: this.afterTitle },
      onAdd: () => {
        const at = this.placeNow()
        return (task) => this.added(task, at)
      },
    })
    this.details = new DetailsStore({
      ...{ tasks, selection, api, hold },
      onReplaced: (next) => this.goOnWith(next),
      onMoved: (moved) => this.commands.tellMoved(moved),
    })
    const { notes, subtasks } = this.details
    this.commands = new TaskCommands({
      ...{ api, selection, notes, subtasks, notice },
      stopsSession: (task) => this.stopping.ask(stores.focus.session?.data ?? null, task),
      onUndone: (moved, next) => {
        if (selection.selectedId === moved) this.goOnWith(next)
      },
    })
    const { commands } = this
    this.rows = new TaskRows({ stores, selection, commands, filter: () => this.list.filter })
    this.newTask = new NewTaskStore({
      ...{ file: api.draft, hold, visit: () => stores.place.visit },
      firstDraft: (day) => {
        const { calendar, module, list } = this.view
        const { project } = this.list
        // The form opened over a project that takes no tasks cannot give it one.
        const isElsewhere = this.aside || (project && !takesTasks(project))
        const draft = newDraft(isElsewhere ? 'inbox' : list, stores.today)
        return { ...draft, day: day ?? (module === 'calendar' ? calendar.day : null) ?? draft.day }
      },
    })
    this.tools = new TimeTools({
      ...{ stores, notice, onOpen: this.openOccurrence },
      onLost: () => this.focusList(),
    })
    makeObservable<this, 'goOnWith' | 'showCreated'>(this, {
      ...{ found: observable, listFocus: observable, onLeft: action, seen: computedStruct },
      ...{ goOnWith: action, showCreated: action },
    })
  }

  private get view() {
    return this.stores.place.view ?? firstView
  }
  /** Whether a module without the open list is open: details open there beside it. */
  private get aside() {
    return this.view.module !== 'tasks'
  }

  // What the user does.

  /** Runs what leaves the selected task once an edit of its title is saved, else stays at it. */
  readonly afterTitle = (go: () => void) => this.details.title.after(() => runInAction(go))
  /** The user goes to another list or module: nothing of this one stays selected. */
  readonly onLeft = (to: 'list' | 'module') => {
    this.selection.choose(null)
    if (to === 'module') this.newTask.close()
  }

  /**
   * Selects a task, or a subtask, which then shows under its task; with `keep` it stays selected also
   * once the list no longer shows it.
   */
  readonly select = action((task: OpenedTask | TaskListItem, keep?: boolean) => {
    const { place } = this.stores
    this.selection.choose(this.opened(task), keep)
    const { occurrence, expanded } = this.view
    const shown = task.parent ? withExpanded(expanded, task.parent.taskId, true) : expanded
    // Only what changes is saved: the kept place may not have been read.
    const change = {
      ...(task.id === occurrence ? {} : { occurrence: task.id }),
      ...(shown === expanded ? {} : { expanded: shown }),
    }
    if (Object.keys(change).length > 0) place.move(change)
  })
  /**
   * Opens or closes the details beside the lists, which stay so also in another list and after a restart.
   * The other modules open theirs for one task at a time.
   */
  readonly showDetails = (isShown: boolean) => {
    if (!this.aside) this.stores.place.showDetails(isShown)
  }
  /** Moves the focus to the list. */
  readonly focusList = () => runInAction(() => (this.listFocus += 1))
  readonly foundOpened = () => runInAction(() => (this.found = null))

  /** Opens a task or a subtask the search found, in the list it leads to. */
  readonly openFound = ({ item, opens }: SearchResult) =>
    this.afterTitle(() => {
      const { place } = this.stores
      this.newTask.close()
      // Another module opens the details beside it, as of any task it does not show.
      this.selection.choose(this.opened(item), this.aside)
      if (item.parent && item.deletedAt === null) place.expand(item.parent.taskId, true)
      if (opens && !this.aside) place.openList(opens, item.id)
      else place.select(item.id)
      this.found = item.id
    })

  /** Opens a task or a subtask from outside the lists where the user is, else in its own list. */
  readonly openTask = (item: TaskListItem) => {
    const isListed = this.list.rows?.some(
      ({ id, children }) => id === item.id || children.some((child) => child.id === item.id),
    )
    this.openFound({ item, opens: isListed ? null : homeOf(item) })
  }
  /** `openTask` by the id of the occurrence; false when it is gone. */
  readonly openOccurrence = async (occurrence: string) => {
    const task = await this.api.readTask(occurrence)
    if (!task) return false
    this.openTask(asListItem(this.aside ? 'all' : this.view.list, this.stores.today, task))
    return true
  }
  /**
   * What the user looks at, for «Вижу: …» of the Assistant: the selected task, else the open list or module. A
   * deleted task is nothing to talk about.
   */
  get seen(): Seen {
    const { selected } = this.selection
    if (selected && !isDeleted(selected.occurrence)) {
      const { taskId, parent, occurrence } = selected
      const id = taskReference({ taskId, series: occurrence.series })
      return { kind: 'task', id, name: pathLabel({ parent, title: occurrence.task.title }) }
    }
    const { module, list } = this.view
    if (module !== 'tasks') return { kind: 'module', id: module, name: moduleNames[module] }
    const { title, narrowed } = listHeading(list, this.list.filter, this.subject)
    const name = [title, ...narrowed].join(' · ')
    if (typeof list === 'string') return { kind: 'list', id: list, name }
    return 'project' in list
      ? { kind: 'project', id: list.project, name }
      : { kind: 'label', id: list.label, name }
  }

  /**
   * Opens the form «Новая задача», for `day` if one is given: a draft goes to it. Without it a new form has
   * the day of the open list or of the calendar.
   */
  readonly openForm = (day?: string) =>
    this.afterTitle(() => {
      this.panel.bringDetailsForward()
      this.newTask.open(day)
    })
  /** Creates the task of the form and shows it; null if it was not created, which `newTask` tells. */
  async create() {
    const at = this.placeNow()
    const task = await this.newTask.create()
    if (!task) return null
    return {
      task,
      /** Tells that it was created and selects it, in «Входящие» if the list does not show it. */
      show: () => {
        this.commands.tellCreated(task)
        this.showCreated(task, at)
      },
    }
  }
  /** Deletes a label and tells it with «Отменить»; true once it is gone. */
  readonly removeLabel = async (label: Label) => {
    const undo = await label.remove()
    if (undo)
      this.notice.show({
        label: 'Метка удалена',
        undo: { run: undo, failure: 'Не удалось вернуть метку.' },
        near: 'sidebar',
      })
    return undo !== null
  }

  /** Follows the space until the returned stop is called, which gives up what is typed in it. */
  start() {
    const { stores, selection, list, details } = this
    const { place, projects, labels } = stores
    const stops = [
      this.opening.start(),
      this.newTask.start(),
      selection.follow(),
      // A kept place may name a project this file does not have: Today opens instead.
      this.when(
        () => listProject(this.view.list) !== null && projects.all !== null && !list.project,
        () => place.move({ list: firstView.list, filter: noFilter }),
      ),
      // The label of the list was deleted, here or on another device.
      this.when(
        () => {
          const label = listLabel(this.view.list)
          return label !== null && labels.all !== null && !labels.find(label)
        },
        () => place.move({ list: 'all', filter: noFilter }),
      ),
      reaction(
        () => selection.selectedId,
        (id) => stores.showDetailsOf(id),
        { fireImmediately: true },
      ),
      // The first task shown in place of one the list does not have is selected: neither a task that
      // comes before it now nor the return of the previous one changes the open details. A place that
      // was not read keeps what it holds until the user chooses.
      reaction(
        () => {
          const { selectedId } = selection
          const isReplaced = selectedId !== null && selectedId !== place.view?.occurrence
          return place.isKnown && !list.isNarrowing && isReplaced ? selectedId : null
        },
        (id) => id !== null && place.select(id),
        { fireImmediately: true },
      ),
    ]
    return () => {
      stops.forEach((stop) => stop())
      this.notice.end()
      details.notes.end()
      details.subtasks.typed.end()
    }
  }

  private when(isTrue: () => boolean, act: () => void) {
    return reaction(isTrue, (now) => now && act(), { fireImmediately: true })
  }

  private opened(task: OpenedTask | TaskListItem) {
    return task instanceof OpenedTask ? task : this.stores.tasks.openedItem(task)
  }
  /** Where the user is, for what waits for an answer: they may have gone on meanwhile. */
  private placeNow() {
    return { visit: this.stores.place.visit, filter: this.view.filter }
  }
  private get subject() {
    return { project: this.list.project, labels: this.stores.labels.all ?? [] }
  }

  /** The details go on with `next`: the lists do not show the occurrence of before any more. */
  private goOnWith(next: TaskOccurrence) {
    const { place, today } = this.stores
    this.selection.create(this.opened(asListItem(this.view.list, today, next)))
    place.move({ occurrence: next.id })
    // Closed details stay closed.
    if (this.aside || !this.view.detailsHidden) this.found = next.id
  }
  private added(task: TaskOccurrence, at: ReturnType<OpenSpace['placeNow']>) {
    this.commands.tellCreated(task)
    const { list } = this.view
    const next = listAfterAdding(list, this.stores.today, task, this.list.filter, this.subject)
    // An edit the user has not finished keeps its task, unless the list has to change.
    if (!this.details.title.isEditing || listKey(next) !== listKey(list))
      this.afterTitle(() => this.showCreated(task, at))
  }
  private showCreated(task: TaskOccurrence, at: ReturnType<OpenSpace['placeNow']>) {
    const now = this.placeNow()
    if (now.visit !== at.visit || now.filter !== at.filter) return
    const { place, today } = this.stores
    const { subject } = this
    const { filter } = this.list
    // The calendar stays at its month, whatever day the task is planned for, and the focus at its session.
    if (this.aside) {
      this.selection.create(this.opened(asListItem('all', today, task)))
      return place.move({ occurrence: task.id })
    }
    const { list } = this.view
    const next = listAfterAdding(list, today, task, filter, subject)
    this.selection.create(this.opened(asListItem(next, today, task)))
    place.move({
      list: next,
      filter: filterAfterAdding(list, today, task, filter, subject),
      occurrence: task.id,
    })
  }
}
