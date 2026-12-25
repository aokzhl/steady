import { OpenedTask, type Label, type SpaceStore } from '@steady/stores'
import { isInCalendar } from '@steady/task-sync/calendar'
import { noFilter, workingFilter } from '@steady/task-sync/list-filter'
import { takesTasks } from '@steady/task-sync/project'
import { childrenShown, withExpanded } from '@steady/task-sync/subtask'
import { newDraft } from '@steady/task-sync/task-draft'
import {
  asListItem,
  filterAfterAdding,
  inList,
  listAfterAdding,
  listKey,
  listLabel,
  listProject,
  quickAddDay,
  quickAddLabels,
  quickAddProject,
} from '@steady/task-sync/task-list'
import { homeOf } from '@steady/task-sync/task-search'
import { firstView } from '@steady/task-sync/view-state'
import {
  action,
  computed,
  computedStruct,
  makeObservable,
  observable,
  observableRef,
  reaction,
  runInAction,
} from 'mobx'
import type { FocusSession } from '@/modules/focus'
import type {
  FirstLoad,
  ListFilter,
  PomodoroLaunch,
  SearchResult,
  SessionTool,
  TaskListItem,
  TaskOccurrence,
} from '@/shared/api'
import { holdUnsavedInput } from '@/shared/lib/unsaved-input'
import type { WindowApi } from '../api/window-api'
import { DetailsStore } from './details'
import { knownLists } from './known-lists'
import { NewTaskStore } from './new-task'
import { createNotes } from './notes'
import { NoticeStore } from './notice'
import { QuickAddStore } from './quick-add'
import { SelectionStore } from './selection'
import { StopQuestion } from './stop-question'
import { createSubtasks } from './subtasks'
import { TaskCommands } from './task-commands'
import { PlainTasks } from './task-space'
import { TitleGuard } from './title-edit'

const pomodoroStarted = 'Помодоро началось'

/** The task «Настроить помодоро…» was opened for; `from` gets the focus back. */
type PomodoroTarget = { occurrence: string; title: string; from: HTMLElement | null }

type OpenSpaceProps = {
  /** The scope of the account context. */
  scope: string
  stores: SpaceStore
  api: WindowApi
  hold?: typeof holdUnsavedInput
}

/**
 * The open space of the window: what the user does with its tasks wherever they are in it. The records
 * and the place are of the stores; here are the selected task, what is typed and not saved yet, the
 * notice and the commands that change several of them. One for the space: it never changes, and what reads it
 * is an `observer`.
 */
export class OpenSpace {
  readonly scope: string
  readonly stores: SpaceStore
  /** The tasks as plain items, for the screens that are not on the models yet. */
  readonly plain: PlainTasks
  readonly title = new TitleGuard()
  /** What the last command did, with its undo. */
  readonly notice = new NoticeStore()
  readonly stopping = new StopQuestion()
  readonly selection: SelectionStore
  readonly details: DetailsStore
  /** The notes being written, also of tasks that are not selected any more. */
  readonly notes: ReturnType<typeof createNotes>
  /** The titles typed for new subtasks, also of tasks that are not selected any more. */
  readonly subtasks: ReturnType<typeof createSubtasks>
  readonly commands: TaskCommands
  readonly newTask: NewTaskStore
  readonly quickAdd: QuickAddStore
  /** Whether the account's tasks have reached this Mac; null until it is known. */
  firstLoad: FirstLoad | null = null
  /** The openings of the space by `retry`: what watches it by itself begins anew with each one. */
  opening = 0
  /** While it is being opened anew. */
  isReopening = false
  /** The occurrence whose details open once it is selected; null without one. */
  found: string | null = null
  /** Counts the requests to move the focus to the list, once it is there. */
  listFocus = 0
  configuring: PomodoroTarget | null = null
  /** The visit the form was opened in. */
  private formVisit = 0
  /** The visit the user took the label of the list from the quick add line in. */
  private unlabelledVisit: number | null = null
  /** Between `start` and its stop. */
  private isStarted = false
  private unfollow = () => {}
  private unfollowFocus = () => {}
  private readonly api: WindowApi

  constructor({ scope, stores, api, hold = holdUnsavedInput }: OpenSpaceProps) {
    this.scope = scope
    this.stores = stores
    this.api = api
    this.plain = new PlainTasks(stores)
    const { tasks } = stores
    const { plain, title } = this
    this.selection = new SelectionStore(
      {
        get occurrence() {
          return stores.place.view?.occurrence ?? null
        },
        get rows() {
          return tasks.hasRowsOf(stores.request) ? tasks.rows : null
        },
        get isEditing() {
          return title.isEditing
        },
        get isNarrowing() {
          return plain.isNarrowing
        },
      },
      tasks,
    )
    this.notes = createNotes(api.setNote, hold)
    this.subtasks = createSubtasks(api.addChild, hold)
    this.commands = new TaskCommands({
      api,
      ...{ selection: this.selection, notes: this.notes, subtasks: this.subtasks },
      notice: this.notice,
      stopsSession: (task) => this.stopping.ask(stores.focus.session?.data ?? null, task),
      onUndone: (moved, next) => {
        if (this.selection.selectedId === moved) this.goOnWith(next)
      },
    })
    this.details = new DetailsStore({
      ...{ tasks, selection: this.selection },
      onReplaced: (next) => this.goOnWith(next),
      onMoved: (moved) => this.commands.tellMoved(moved),
    })
    makeObservable<
      this,
      'formVisit' | 'unlabelledVisit' | 'subject' | 'aside' | 'goOnWith' | 'showCreated'
    >(this, {
      ...{ firstLoad: observable, opening: observable, isReopening: observable },
      ...{ found: observable, listFocus: observable, configuring: observableRef },
      ...{ formVisit: observable, isFormHere: computed },
      ...{ unlabelledVisit: observable, quickLabel: computedStruct },
      ...{ lists: computed, project: computedStruct, subject: computed, filter: computedStruct },
      ...{ aside: computed, focus: computed, projectSession: computedStruct },
      ...{ markedRow: computed, focusRow: computed },
      ...{ goOnWith: action, showCreated: action },
    })
    this.newTask = new NewTaskStore({
      ...{ file: api.draft, hold },
      firstDraft: (day) => {
        const { calendar, module, list } = this.view
        // The form opened over a project that takes no tasks cannot give it one.
        const isElsewhere = this.aside || (this.project && !takesTasks(this.project))
        const draft = newDraft(isElsewhere ? 'inbox' : list, stores.today)
        return { ...draft, day: day ?? (module === 'calendar' ? calendar.day : null) ?? draft.day }
      },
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
      onAdd: () => {
        const at = this.placeNow()
        return (task) => this.added(task, at)
      },
    })
  }

  private get view() {
    return this.stores.place.view ?? firstView
  }
  /** Whether a module without the open list is open: details open there beside it. */
  private get aside() {
    return this.view.module !== 'tasks'
  }

  /** The projects and the labels as plain data. */
  get lists() {
    return knownLists(this.stores)
  }
  /** The project whose list is open; null for a shared list, or until it is known. */
  get project() {
    return this.lists.projects.find(listProject(this.view.list))
  }
  private get subject() {
    return { project: this.project, labels: this.lists.labels.all ?? [] }
  }
  /** What narrows the open list, as far as it works there. */
  get filter(): ListFilter {
    const { filter, list } = this.view
    const { all } = this.lists.labels
    return all ? workingFilter(filter, list, all, this.project) : filter
  }

  /** The session of a time tool, whatever is open. */
  get focus(): FocusSession {
    const { focus } = this.stores
    const { session } = focus
    return {
      shown: session && { session: session.data, at: session.at },
      start: focus.start,
      change: async (_session, action) => (await session?.change(action)) ?? false,
      adjust: async (_session, minutes) => (await session?.adjust(minutes)) ?? false,
      save: async () => (await session?.save()) ?? false,
    }
  }
  /** What the session means for the projects. */
  get projectSession() {
    return { project: this.stores.focus.session?.data.project ?? null, open: this.openSession }
  }

  /** The occurrence whose row stands out: with its details closed none does. */
  get markedRow() {
    const { module, detailsHidden } = this.view
    return module === 'tasks' && detailsHidden ? null : this.selection.selectedId
  }
  /** The row of the open list that takes the focus back from the details. */
  get focusRow() {
    return this.focusRowIn(this.plain.items)
  }
  /** The same among the tasks another place shows; without `childRows` it has none of their subtasks. */
  focusRowIn(items: readonly TaskListItem[] | null, childRows = true) {
    const { selected } = this.selection
    const parent = this.parentRowIn(items)
    // Without its own row a subtask has the one of its task to go back to.
    const hasRow =
      !parent ||
      (childRows &&
        childrenShown(parent, this.view.expanded)?.open &&
        parent.children.some(({ id }) => id === selected?.id))
    return hasRow ? (selected?.id ?? null) : parent.id
  }
  /** The task of the selected subtask among `items`. */
  parentRowIn(items: readonly TaskListItem[] | null) {
    const id = this.selection.selected?.parent?.id
    return (id !== undefined && items?.find((item) => item.id === id)) || null
  }

  // What the user does.

  /** Runs what leaves the selected task once an edit of its title is saved, else stays at it. */
  readonly afterTitle = (go: () => void) => this.title.after(() => runInAction(go))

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

  /** Narrows the open list. */
  readonly narrow = (filter: ListFilter) =>
    this.afterTitle(() => {
      this.selection.choose(null)
      this.stores.place.narrow(filter)
    })

  /**
   * Opens the form «Новая задача», for `day` if one is given: a draft goes to it. Without it a new form has
   * the day of the open list or of the calendar.
   */
  readonly openForm = (day?: string) =>
    this.afterTitle(() => {
      this.formVisit = this.stores.place.visit
      this.newTask.open(day)
    })
  /** Whether the form was opened where the user is now: a narrow window shows it only then. */
  get isFormHere() {
    return this.formVisit === this.stores.place.visit
  }
  /** Creates the task of the form and shows it; false if it was not created, which `newTask` tells. */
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

  /** The label of the list, which the quick add line gives until the user takes it away for this visit. */
  get quickLabel() {
    if (this.unlabelledVisit === this.stores.place.visit) return null
    return this.lists.labels.find(quickAddLabels(this.view.list)[0] ?? null)
  }

  readonly withoutLabel = () => runInAction(() => (this.unlabelledVisit = this.stores.place.visit))

  readonly setCompleted = (id: string, completed: boolean) =>
    this.stores.tasks.occurrenceFor({ id }).setCompleted(completed)
  /** Skips an occurrence of a week, or takes the skip back: one choice with its mark. */
  readonly setSkipped = (id: string, skipped: boolean) =>
    this.stores.tasks.occurrenceFor({ id }).setSkipped(skipped)
  /**
   * Skips a week from its row; a list that shows it no more tells it with «Отменить», and its details
   * stay open.
   */
  async skipFromRow(item: TaskListItem) {
    // The next week takes its row, which may leave the list with the menu that had the focus: the
    // details do not jump to another task.
    if (this.selection.selectedId === item.id) this.selection.hold(item.id)
    if ((await this.setSkipped(item.id, true)) && this.leavesSkipped(item))
      this.commands.tellSkipped(item.id)
  }
  /** Whether what is open shows the week no more once it is skipped. */
  leavesSkipped(item: TaskListItem) {
    const { module, calendar, list } = this.view
    const skipped = { ...item, skipped: true }
    return module === 'calendar'
      ? !isInCalendar(skipped, calendar.completed)
      : !inList(list, this.stores.today, skipped, this.filter)
  }
  /**
   * Moves an occurrence as it shows now to `day`, null for none, and tells it with «Отменить»; the rest of
   * its schedule and its mark stay. A move that is not saved is in `plain.notSaved.schedule`.
   */
  async moveTask(item: TaskListItem, day: string | null) {
    // It may leave the open list, but not the details.
    this.selection.hold(item.id)
    const moved = await this.stores.tasks.occurrenceFor(item).move(day)
    if (moved) this.commands.tellMoved(moved)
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

  /** Starts a tool for an occurrence, or without a task, and tells it, or why it did not start. */
  readonly startTool = async (tool: SessionTool, occurrence: string | null) => {
    const failure = await this.stores.focus.start(tool, occurrence)
    const started = tool === 'pomodoro' ? pomodoroStarted : 'Секундомер запущен'
    this.notice.show({ label: failure ?? started, undo: null })
  }
  /** «Настроить помодоро…»: opens the settings to start a pomodoro with; null closes them. */
  readonly configurePomodoro = (target: PomodoroTarget | null) =>
    runInAction(() => (this.configuring = target))
  /** Starts the pomodoro that was configured and tells it; the result is why it did not start. */
  readonly launchPomodoro = async (launch: PomodoroLaunch) => {
    const { occurrence } = this.configuring!
    const failure = await this.stores.focus.start('pomodoro', occurrence, launch)
    if (failure === null) this.notice.show({ label: pomodoroStarted, undo: null })
    return failure
  }
  /** Opens the task of the session where the user is, else in its own list. */
  readonly openSession = async () => {
    const owner = this.stores.focus.session?.data.owner
    const task = owner && (await this.api.readTask(owner.occurrence))
    if (!task) {
      this.notice.show({ label: 'Не удалось открыть задачу сессии.', undo: null })
      return this.focusList()
    }
    const item = asListItem(this.aside ? 'all' : this.view.list, this.stores.today, task)
    const isListed = this.plain.items?.some(
      ({ id, children }) => id === item.id || children.some((child) => child.id === item.id),
    )
    this.openFound({ item, opens: isListed ? null : homeOf(item) })
  }

  /**
   * Reads the tasks and the place anew after they could not be read; with `keepList`, as for a
   * title typed for the day of the list, the list stays. The failure shows until the list answers.
   */
  async retry(keepList: boolean) {
    const { place } = this.stores
    if (keepList) place.move({ list: this.view.list })
    runInAction(() => (this.isReopening = true))
    // Also after a refusal, which the watches report.
    await this.api.reopen().catch(() => {})
    await place.restore()
    runInAction(() => {
      this.isReopening = false
      this.opening += 1
    })
    this.follow()
  }

  /** Follows the space until the returned stop is called, which gives up what is typed in it. */
  start() {
    const { stores, selection } = this
    const { place } = stores
    void place.restore()
    this.isStarted = true
    this.follow()
    const stops = [
      this.newTask.start(),
      selection.follow(),
      // A kept place may name a project this file does not have: Today opens instead.
      this.when(
        () =>
          listProject(this.view.list) !== null && this.lists.projects.all !== null && !this.project,
        () => place.move({ list: firstView.list, filter: noFilter }),
      ),
      // The label of the list was deleted, here or on another device.
      this.when(
        () => {
          const label = listLabel(this.view.list)
          return label !== null && this.lists.labels.all !== null && !this.lists.labels.find(label)
        },
        () => place.move({ list: 'all', filter: noFilter }),
      ),
      reaction(
        () => selection.selectedId,
        (id) => stores.showDetailsOf(id),
        {
          fireImmediately: true,
        },
      ),
      // The first task shown in place of one the list does not have is selected: neither a task that
      // comes before it now nor the return of the previous one changes the open details. A place that
      // was not read keeps what it holds until the user chooses.
      reaction(
        () => {
          const { selectedId } = selection
          const isReplaced = selectedId !== null && selectedId !== place.view?.occurrence
          return place.isKnown && !this.plain.isNarrowing && isReplaced ? selectedId : null
        },
        (id) => id !== null && place.select(id),
        { fireImmediately: true },
      ),
      // The clock of the window stops while the Mac sleeps, and the one of main does not.
      this.api.onResumed(() => this.followFocus()),
    ]
    return () => {
      this.isStarted = false
      stops.forEach((stop) => stop())
      this.unfollow()
      this.unfollowFocus()
      this.notice.end()
      this.notes.end()
      this.subtasks.typed.end()
    }
  }

  /** Watches the space, anew if it does already. */
  private follow() {
    // It may have been closed while it was being opened anew.
    if (!this.isStarted) return
    this.unfollow()
    this.followFocus()
    const stops = [
      this.stores.watch(),
      this.api.watchFirstLoad((load) => runInAction(() => (this.firstLoad = load ?? 'loaded'))),
    ]
    this.unfollow = () => stops.forEach((stop) => stop())
  }
  private followFocus() {
    this.unfollowFocus()
    this.unfollowFocus = this.stores.focus.watch()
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
    const next = listAfterAdding(list, this.stores.today, task, this.filter, this.subject)
    // An edit the user has not finished keeps its task, unless the list has to change.
    if (!this.title.isEditing || listKey(next) !== listKey(list))
      this.afterTitle(() => this.showCreated(task, at))
  }
  private showCreated(task: TaskOccurrence, at: ReturnType<OpenSpace['placeNow']>) {
    const now = this.placeNow()
    if (now.visit !== at.visit || now.filter !== at.filter) return
    const { place, today } = this.stores
    const { filter, subject } = this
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
