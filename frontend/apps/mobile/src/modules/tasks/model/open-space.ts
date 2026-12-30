import type { Label, OpenedTask } from '@steady/stores'
import type { Seen } from '@steady/stores/assistant-api'
import type {
  FirstLoad,
  ListContext,
  ListFilter,
  MovedOccurrence,
  SearchResult,
  TaskOccurrence,
  ViewModule,
} from '@steady/task-sync'
import { taskReference } from '@steady/task-sync/asked-tasks'
import { openedFilter, workingFilter } from '@steady/task-sync/list-filter'
import { pathLabel, withExpanded } from '@steady/task-sync/subtask'
import type { SubtaskKeeper } from '@steady/task-sync/subtask-keeper'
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
import { refusalOf } from '@steady/task-sync/task-refusal'
import { movedLabel } from '@steady/task-sync/task-schedule'
import { homeOf } from '@steady/task-sync/task-search'
import { firstView } from '@steady/task-sync/view-state'
import {
  computed,
  computedStruct,
  makeObservable,
  observable,
  observableRef,
  reaction,
  runInAction,
  when,
} from 'mobx'
import type { PhoneStore } from '@/modules/space'
import { reopenTasks, tasksFor, watchSpace } from '@/modules/task-space'
import { forgetNotes, restoreTask, saveWaitingNotes } from '@/modules/task-note'
import { createMovingRows } from '@/shared/lib/moving-rows'
import { NoticeStore } from '@/shared/lib/notice-store'
import { createSubtaskTitles } from '../commons/model/subtasks'
import type { OpenSheet } from '../task-details'
import { moduleNames } from './module-names'
import { readTask } from './read-task'

type AddedTask = {
  id: string
  /** Whether its details open too, as after the full form. */
  details: boolean
}

/** A result of the search whose details are to open, in the module it was looked for from. */
type FoundTask = { id: string; module: ViewModule }

/** What the file of an owner holds as a whole. */
export type TaskStorage = {
  /** Whether it has no task at all. */
  empty: boolean
  /** Whether the tasks of an account have reached it; the guest has none to wait for. */
  firstLoad: FirstLoad
}

/** A task as the Assistant is told of it; a deleted one is nothing to talk about. */
export function seenTask({ taskId, parent, occurrence }: OpenedTask): Seen | null {
  if (isDeleted(occurrence)) return null
  const id = taskReference({ taskId, series: occurrence.series })
  return { kind: 'task', id, name: pathLabel({ parent, title: occurrence.task.title }) }
}

/**
 * The open space of the guest or an account: what the user does with its tasks whatever screen shows them.
 * The records and the place are of the stores. One for the space: it never changes, and what reads it is
 * an `observer`.
 */
export class OpenSpace {
  readonly owner: string
  readonly stores: PhoneStore
  /** What the last command did, with «Отменить». */
  readonly notice = new NoticeStore()
  /** What the user types for new subtasks of the saved tasks. */
  readonly subtaskTitles: SubtaskKeeper
  private firstLoad: FirstLoad | null = null
  /** Counts the openings of the file by `retry`: what watches it by itself begins anew with each. */
  opening = 0
  isRetrying = false
  /** The task just added, until its list has brought it into view or opened its details. */
  added: AddedTask | null = null
  /** Until its details are open. */
  found: FoundTask | null = null
  isRestoringProject = false
  private isRemovingLabel = false
  private readonly rows = createMovingRows()
  /** The details on screen, which the space reads one at a time: the ones over the others. */
  private sheets: readonly OpenSheet[] = []
  /** Opens an occurrence over what covers the lists, as the chat of the Assistant does; null while nothing does. */
  private openOver: ((occurrence: string) => void) | null = null
  private isStarted = false
  private unfollow = () => {}

  constructor(owner: string, stores: PhoneStore) {
    this.owner = owner
    this.stores = stores
    this.subtaskTitles = createSubtaskTitles(owner)
    makeObservable<this, 'firstLoad' | 'sheets'>(this, {
      sheets: observableRef,
      ...{ firstLoad: observable, opening: observable, isRetrying: observable },
      ...{ added: observableRef, found: observableRef, isRestoringProject: observable },
      ...{ storage: computedStruct, project: computed, label: computed, working: computedStruct },
      seen: computedStruct,
    })
  }

  private get view() {
    return this.stores.place.view ?? firstView
  }
  /** Why a list may be empty; null until it is known. */
  get storage(): TaskStorage | null {
    const { firstLoad } = this
    const { empty } = this.stores.tasks
    return empty === null || firstLoad === null ? null : { empty, firstLoad }
  }
  /** The file could not be opened or read, so nothing can be written either. */
  get isUnreadable() {
    return this.stores.isUnreadable
  }
  /** The project whose list is open; null for a shared list and until it is known. */
  get project() {
    return this.stores.projects.find(listProject(this.view.list))
  }
  /** The label whose list is open; null for another list and until it is known. */
  get label() {
    return this.stores.labels.find(listLabel(this.view.list))
  }
  /** What of the filter works in the list on screen, see `workingFilter`. */
  get working(): ListFilter {
    const { list, filter } = this.view
    const labels = this.stores.labels.data
    // Until the labels are read none of the chosen ones is taken for a deleted one.
    return labels ? workingFilter(filter, list, labels, this.project) : filter
  }

  /**
   * Opens a list with `filter`, else with what stays of the one on screen, see `openedFilter`, and
   * the subtasks of `parent` (`taskId`) shown; `module` opens too, the same one by default.
   */
  private show(
    list: ListContext,
    { filter, parent, module }: { filter?: ListFilter; parent?: string; module?: ViewModule } = {},
  ) {
    const { list: open, filter: shown, expanded } = this.view
    this.stores.place.move({
      list: listKey(list) === listKey(open) ? open : list,
      filter: filter ?? openedFilter(list, shown),
      ...(module === undefined ? {} : { module }),
      ...(parent === undefined ? {} : { expanded: withExpanded(expanded, parent, true) }),
    })
  }

  /**
   * Shows a task just added, in the list of its project or «Входящие» if the current list has no
   * place for it, without the filters that would hide it, and offers to undo it. The user may have gone on
   * to another list while the task was being written.
   */
  readonly showAdded = (task: TaskOccurrence, { details } = { details: false }) => {
    const { list, filter: shown, module } = this.view
    const { today, labels } = this.stores
    const subject = { project: this.project, labels: labels.data ?? [] }
    const next = listAfterAdding(list, today, task, shown, subject)
    const filter = filterAfterAdding(list, today, task, shown, subject)
    if (next !== list || filter !== shown) this.show(next, { filter })
    // Its details would cover another module, opened while the task was being written.
    runInAction(() => (this.added = { id: task.id, details: details && module === 'tasks' }))
    this.tellAdded(task)
  }
  readonly clearAdded = () => runInAction(() => (this.added = null))

  /**
   * Shows a result of the search with its details open: in the tasks over the list that has it, in
   * another module over that one.
   */
  readonly showFound = ({ item, opens }: SearchResult, module: ViewModule = this.view.module) => {
    const { list, filter } = this.view
    if (module === 'tasks')
      this.show(opens ?? list, {
        module,
        ...(opens === null ? { filter } : {}),
        // The row of a subtask is there once its task shows it.
        ...(item.parent ? { parent: item.parent.taskId } : {}),
      })
    runInAction(() => (this.found = { id: item.id, module }))
  }
  readonly clearFound = () => runInAction(() => (this.found = null))
  /** Shows the task of the session with its details open, by its occurrence: where the user is, or in its list. */
  readonly showOccurrence = async (id: string) => {
    if (this.openOver) this.openOver(id)
    else await this.showInList(id, 'Не удалось открыть задачу сессии.')
  }
  /**
   * Shows an occurrence with its details open, by its id, in the tasks: over the list on screen if it is
   * there, else over the one that has it. One that is gone tells the `failure`.
   */
  readonly showInList = async (id: string, failure: string) => {
    const { today } = this.stores
    const read = await readTask(this.owner, id)
    if (read === null) return this.notice.show({ label: failure, undo: null })
    const item = asListItem('all', today, read)
    const { list, filter } = this.view
    const search = { query: item.title, list, filter, today, everywhere: false }
    const { results } = await tasksFor(this.owner).searchTasks(search)
    const isHere = results.some((result) => result.item.id === id)
    this.showFound({ item, opens: isHere ? null : homeOf(item) }, 'tasks')
  }

  /** Tells that a task was created and offers to undo it. */
  readonly tellAdded = ({ taskId }: Pick<TaskOccurrence, 'taskId'>) =>
    this.notice.show({
      label: 'Задача создана',
      failure: 'Не удалось отменить добавление.',
      // A task with a session stays until the session is over.
      refusal: refusalOf,
      undo: async () => {
        await tasksFor(this.owner).undoCreation(taskId)
        this.forget(taskId)
      },
    })
  /** Tells that the user moved a task to «Удалённые» and offers to bring it back. */
  readonly tellDeleted = ({ taskId, parent }: Pick<TaskOccurrence, 'taskId' | 'parent'>) =>
    this.notice.show({
      label: `${parent ? 'Подзадача' : 'Задача'} перемещена в «Удалённые»`,
      failure: `Не удалось восстановить ${parent ? 'подзадачу' : 'задачу'}.`,
      undo: () => restoreTask(this.owner, taskId),
    })
  /**
   * Tells that the user moved an occurrence to another day and offers to move it back;
   * `onGoOn` hears what to show instead if the rule gives it no more there.
   */
  readonly tellMoved = (moved: MovedOccurrence, onGoOn: (next: TaskOccurrence) => void) =>
    this.notice.show({
      label: movedLabel(moved),
      failure: moved.to === null ? 'Не удалось вернуть день.' : 'Не удалось отменить перенос.',
      refusal: refusalOf,
      undo: async () => {
        const next = await tasksFor(this.owner).undoMove(moved)
        if (next) onGoOn(next)
      },
    })

  /** How many details are open, one over another. */
  get depth() {
    return this.sheet ? this.sheet.depth + 1 : 0
  }
  /** The details over all the others; a screen that is shown again may bring back the lower ones last. */
  private get sheet(): OpenSheet | null {
    return [...this.sheets].sort((a, b) => b.depth - a.depth)[0] ?? null
  }
  /**
   * What the user looks at, for «Вижу: …» of the Assistant: the task whose details are open, else the open list or
   * module.
   */
  get seen(): Seen {
    const task = this.sheet?.task
    const seen = task ? seenTask(task) : null
    if (seen) return seen
    const { module, list } = this.view
    if (module !== 'tasks') return { kind: 'module', id: module, name: moduleNames[module] }
    const { project, working } = this
    const labels = this.stores.labels.data ?? []
    const { title, narrowed } = listHeading(list, working, { project, labels })
    const name = [title, ...narrowed].join(' · ')
    if (typeof list === 'string') return { kind: 'list', id: list, name }
    return 'project' in list
      ? { kind: 'project', id: list.project, name }
      : { kind: 'label', id: list.label, name }
  }
  /** Closes all the details, each once what is typed in it is kept, then goes on to `next`. */
  readonly leaveDetails = (next: () => void): void => {
    const { sheet } = this
    if (!sheet) return next()
    const goOn = () => this.leaveDetails(next)
    void sheet.leave(() => void when(() => !this.sheets.includes(sheet), goOn))
  }
  /** Opens the tasks with `open` while something stands over the lists, until the returned stop is called. */
  readonly openOverWith = (open: (occurrence: string) => void) => {
    this.openOver = open
    return () => {
      this.openOver = null
    }
  }

  /** Reads the details of a sheet, unless another one is over it, until the returned stop is called. */
  readDetails(sheet: OpenSheet) {
    runInAction(() => (this.sheets = [...this.sheets, sheet]))
    return () => {
      runInAction(() => (this.sheets = this.sheets.filter((other) => other !== sheet)))
    }
  }

  /** Gives up what is typed for a task that is gone for good, by its `taskId`. */
  forget(taskId: string) {
    this.subtaskTitles.drop([taskId])
    forgetNotes(this.owner, taskId)
  }

  /** Brings a project back from the archive with its tasks; tells whether it is written. */
  readonly restoreProject = (id: string) =>
    this.rows.run(async () => {
      runInAction(() => (this.isRestoringProject = true))
      const done = (await this.stores.projects.find(id)?.restore()) ?? false
      runInAction(() => (this.isRestoringProject = false))
      if (done) saveWaitingNotes(this.owner)
      return done
    })
  /** Deletes a label, whose tasks stay without it, and offers to undo it. */
  readonly removeLabel = async (label: Label) => {
    if (this.isRemovingLabel) return
    this.isRemovingLabel = true
    const undo = await label.remove()
    this.isRemovingLabel = false
    if (undo)
      this.notice.show({
        label: 'Метка удалена',
        failure: 'Не удалось вернуть метку.',
        undo,
      })
  }

  /** Opens the file and the list the user left it at anew. */
  readonly retry = async () => {
    if (this.isRetrying) return
    runInAction(() => (this.isRetrying = true))
    // What watches the file reports one that still cannot be opened.
    await reopenTasks(this.owner).catch((error: unknown) => console.error('Steady tasks', error))
    await this.stores.place.restore()
    runInAction(() => {
      this.isRetrying = false
      this.opening += 1
    })
    this.follow()
  }

  /** Follows the space until the returned stop is called, which gives up what is typed in it. */
  start() {
    const { place, projects, labels } = this.stores
    void place.restore()
    this.isStarted = true
    this.follow()
    const isLoaded = () => this.storage?.firstLoad === 'loaded'
    const stops = [
      this.notice.start(),
      reaction(
        () => this.sheet?.id ?? null,
        (id) => this.stores.showDetailsOf(id),
        { fireImmediately: true },
      ),
      // The project of the list is none of this space, as one whose creation the server refused.
      this.when(
        () => listProject(this.view.list) !== null && projects.all !== null && !this.project,
        isLoaded,
        firstView.list,
      ),
      // The label of the list was deleted, here or on another device.
      this.when(
        () => listLabel(this.view.list) !== null && labels.all !== null && !this.label,
        isLoaded,
        'all',
      ),
    ]
    return () => {
      this.isStarted = false
      stops.forEach((stop) => stop())
      this.unfollow()
      this.subtaskTitles.end()
    }
  }
  /** Opens `list` in place of one that is not there. */
  private when(isGone: () => boolean, isLoaded: () => boolean, list: ListContext) {
    return reaction(
      () => isGone() && isLoaded(),
      (gone) => gone && this.show(list),
      { fireImmediately: true },
    )
  }
  /** Watches the file, anew if it does already. */
  private follow() {
    // The user may have left the space while its file was being opened anew.
    if (!this.isStarted) return
    this.unfollow()
    const stops = [
      this.stores.watch(),
      // Every screen shows the session.
      this.stores.focus.watch(),
      watchSpace(
        this.owner,
        (space, onError) =>
          space.watchFirstLoad((load) => runInAction(() => (this.firstLoad = load)), onError),
        // The records tell that the file cannot be read.
        () => {},
      ),
    ]
    this.unfollow = () => stops.forEach((stop) => stop())
  }
}
