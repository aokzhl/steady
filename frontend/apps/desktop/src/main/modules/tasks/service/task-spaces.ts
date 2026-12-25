import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import type { Worker } from 'node:worker_threads'

import { PowerSyncDatabase } from '@powersync/node'
import type { Schema } from '@powersync/common'
import {
  finishGuestImport,
  guestImportStatus,
  guestTaskSchema,
  importGuest,
  openAccountTasks,
  openGuestTasks,
  readGuestImport,
  settleGuestImport,
  taskSchema,
  untilFirstLoad,
  type AccountFile,
  type GuestImportStatus,
  type ActiveSession,
  type TaskDetails,
  type TaskDraft,
  type DeletedLabel,
  type LabelListItem,
  type ListContext,
  type ListFilter,
  type ProjectColor,
  type ProjectListItem,
  type TaskListCounts,
  type TaskListItem,
  type TaskPriority,
  type BasedOn,
  type MovedOccurrence,
  type PeriodTasks,
  type SpaceRequest,
  type SpaceSnapshot,
  type PomodoroPlan,
  type PomodoroSettings,
  type Profile,
  type SessionAction,
  type SessionTool,
  type TaskSchedule,
  type TaskSearch,
  type TaskSpace,
  type TaskSyncPorts,
  type FirstLoad,
  type ReportRequest,
  type ResultsQueue,
  type TimeReport,
  type TimeResult,
  type TimeResultsFilter,
  type ViewState,
} from '@steady/task-sync'

import { openPowerSyncWorker } from '../api/powersync-worker'

type SessionPorts = Pick<TaskSyncPorts, 'issueSyncToken' | 'authorized' | 'applyTaskChanges'>

/** A running session is measured by it: on macOS it goes on while the Mac sleeps, as the time does. */
const monotonic = () => performance.now()

/** Whose tasks a command works with: the guest's or an account's, by its id. */
export type TaskOwner = 'guest' | (string & {})

/**
 * One open task space for the current context and the renderer watches on it: the guest's file
 * `guest/tasks.sqlite`, never connected, or an account's `accounts/<id>/tasks.sqlite`, synced
 * through PowerSync. Opening another one closes the previous space with all its watches.
 */
export function createTaskSpaces({
  profile,
  endpoint,
  session,
}: {
  /** The profile folder that holds the task files. */
  profile: string
  endpoint: string
  session: SessionPorts
}) {
  type Space = {
    owner: TaskOwner
    tasks: TaskSpace
    database: PowerSyncDatabase
    workers: Worker[]
  }
  let current: Space | null = null
  /** The spaces that close and the work on the file of the guest without its space, one after another. */
  let last: Promise<unknown> = Promise.resolve()
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = last.catch(() => {}).then(work)
    last = next
    return next
  }
  const guestFolder = join(profile, 'guest')
  const accountFolder = (account: string) => join(profile, 'accounts', account)
  const hasFile = (location: string) => existsSync(join(location, 'tasks.sqlite'))
  const watches = new Map<string, () => void>()

  function database(location: string, schema: Schema, workers: Worker[]) {
    mkdirSync(location, { recursive: true, mode: 0o700 })
    return new PowerSyncDatabase({
      schema,
      database: {
        dbFilename: 'tasks.sqlite',
        dbLocation: location,
        implementation: { type: 'node:sqlite' },
        openWorker(...args) {
          const worker = openPowerSyncWorker(...args)
          workers.push(worker)
          return worker
        },
      },
    })
  }

  /** Opens a file for a moment, without its space. */
  function openFile(location: string, schema: Schema): AccountFile {
    const workers: Worker[] = []
    const opened = database(location, schema, workers)
    return {
      database: opened,
      async close() {
        try {
          await opened.close()
        } finally {
          await Promise.all(workers.map((worker) => worker.terminate()))
        }
      },
    }
  }
  const accountFile = async (account: string) =>
    hasFile(accountFolder(account)) ? openFile(accountFolder(account), taskSchema) : null

  /**
   * Works with the file of the guest while the space of the account `owner` is open; null when the guest has
   * none. A move into another account that was interrupted is settled first: this one gets nothing of it.
   */
  function withGuest<T>(
    owner: TaskOwner,
    work: (files: { guest: PowerSyncDatabase; account: PowerSyncDatabase }) => Promise<T>,
  ): Promise<T | null> {
    open(owner)
    const account = current!.database
    return inTurn(async () => {
      if (!hasFile(guestFolder)) return null
      const file = openFile(guestFolder, guestTaskSchema)
      const guest = file.database as PowerSyncDatabase
      try {
        const mark = await readGuestImport(guest)
        if (mark && mark.account !== owner) await settleGuestImport(guest, accountFile)
        return await work({ guest, account })
      } finally {
        await file.close()
      }
    })
  }

  function open(owner: TaskOwner) {
    if (current?.owner === owner) return current.tasks
    void close().catch((error: unknown) => console.error('Steady task space close', error))
    const workers: Worker[] = []
    const before = last
    const opened =
      owner === 'guest'
        ? database(guestFolder, guestTaskSchema, workers)
        : database(accountFolder(owner), taskSchema, workers)
    const tasks =
      owner === 'guest'
        ? openGuestTasks({
            database: opened,
            newId: randomUUID,
            monotonic,
            // The space of the account may still be closing.
            accountFile: (account) => before.catch(() => {}).then(() => accountFile(account)),
          })
        : openAccountTasks({
            database: opened,
            owner,
            endpoint,
            newId: randomUUID,
            monotonic,
            ...session,
          })
    current = { owner, tasks, database: opened, workers }
    followOpen()
    return tasks
  }

  /** Opens a watch of the open space; a failure to read sends null. */
  function watch<T>(
    id: string,
    send: (value: T | null) => void,
    start: (listener: (value: T) => void, onError: (error: Error) => void) => () => void,
  ) {
    if (watches.has(id)) throw new Error('Подписка на задачи уже открыта.')
    const stop = start(send, (error) => {
      console.error('Steady tasks', error)
      send(null)
    })
    watches.set(id, stop)
  }

  /** Who shows the session of whatever space is open, see `session.follow`. */
  let follower: ((read: { session: ActiveSession | null } | null) => void) | null = null
  let unfollow = () => {}
  /** Follows the space that has just opened, or none. */
  function followOpen() {
    unfollow()
    unfollow = () => {}
    const listener = follower
    if (!listener) return
    if (!current) return listener(null)
    unfollow = current.tasks.watchSession(
      (session) => listener({ session }),
      (error) => {
        console.error('Steady session', error)
        listener(null)
      },
    )
  }
  function openTasks() {
    if (!current) throw new Error('Задачи сейчас не открыты.')
    return current.tasks
  }

  function unwatchAll() {
    for (const stop of watches.values()) stop()
    watches.clear()
  }

  /** Closes the open space; what works with it, as a move of the guest into it, ends first. */
  async function close() {
    unwatchAll()
    const closing = current
    current = null
    followOpen()
    await inTurn(async () => closing && closeSpace(closing))
  }
  async function closeSpace(closing: Space) {
    // Whoever has the session next, as the same account after a sign-in, finds it on a pause.
    await closing.tasks
      .suspendSession()
      .catch((error: unknown) => console.error('Steady session', error))
    try {
      // An account's file and its upload queue stay on disk for the next sign-in.
      await closing.tasks.close()
    } finally {
      // PowerSync leaves the workers of a file it could not open running, with the file open.
      await Promise.all(closing.workers.map((worker) => worker.terminate()))
    }
  }

  return {
    /** Watches the items of `list` under `filter` for `today` under the renderer's watch `id`. */
    watchList(
      owner: TaskOwner,
      list: ListContext,
      filter: ListFilter,
      today: string,
      id: string,
      send: (items: TaskListItem[] | null) => void,
    ) {
      watch(id, send, (listener, onError) =>
        open(owner).watchList(list, today, listener, onError, filter),
      )
    },
    /** Watches the tasks of the calendar for a period under the renderer's watch `id`. */
    watchPeriod(
      owner: TaskOwner,
      period: { from: string; through: string },
      today: string,
      id: string,
      send: (tasks: PeriodTasks | null) => void,
    ) {
      watch(id, send, (listener, onError) =>
        open(owner).watchPeriod(period, today, listener, onError),
      )
    },
    /** Watches what the open screens of `request` show under the renderer's watch `id`. */
    watchSpace(
      owner: TaskOwner,
      request: SpaceRequest,
      id: string,
      send: (snapshot: SpaceSnapshot | null) => void,
    ) {
      watch(id, send, (listener, onError) => open(owner).watchSpace(request, listener, onError))
    },
    /** Watches the open tasks of each list for `today` under the renderer's watch `id`. */
    watchCounts(
      owner: TaskOwner,
      today: string,
      id: string,
      send: (counts: TaskListCounts | null) => void,
    ) {
      watch(id, send, (listener, onError) => open(owner).watchCounts(today, listener, onError))
    },
    /** Watches every project with its open tasks under the renderer's watch `id`. */
    watchProjects(
      owner: TaskOwner,
      id: string,
      send: (projects: ProjectListItem[] | null) => void,
    ) {
      watch(id, send, (listener, onError) => open(owner).watchProjects({}, listener, onError))
    },
    /** Watches every label under the renderer's watch `id`. */
    watchLabels(owner: TaskOwner, id: string, send: (labels: LabelListItem[] | null) => void) {
      watch(id, send, (listener, onError) => open(owner).watchLabels(listener, onError))
    },
    /** Tells under the renderer's watch `id` that what the search looks through changed. */
    watchSearched(owner: TaskOwner, id: string, send: (changed: true | null) => void) {
      watch<true>(id, send, (listener, onError) =>
        open(owner).watchSearched(() => listener(true), onError),
      )
    },
    searchTasks(owner: TaskOwner, search: TaskSearch) {
      return open(owner).searchTasks(search)
    },
    /** Watches whether the space has no task at all under the renderer's watch `id`. */
    watchEmpty(owner: TaskOwner, id: string, send: (empty: boolean | null) => void) {
      watch(id, send, (listener, onError) => open(owner).watchEmpty(listener, onError))
    },
    /** Watches whether the account's tasks have reached this Mac under the renderer's watch `id`. */
    watchFirstLoad(owner: TaskOwner, id: string, send: (load: FirstLoad | null) => void) {
      watch(id, send, (listener, onError) => open(owner).watchFirstLoad(listener, onError))
    },
    /** Watches one occurrence for its details under the renderer's watch `id`. */
    watchTask(
      owner: TaskOwner,
      occurrence: string,
      id: string,
      send: (details: TaskDetails | null) => void,
    ) {
      watch<TaskDetails | null>(id, send, (listener, onError) =>
        open(owner).watchTask(occurrence, listener, onError),
      )
    },
    /** Watches the session of a time tool under the renderer's watch `id`. */
    watchSession(
      owner: TaskOwner,
      id: string,
      send: (read: { session: ActiveSession | null } | null) => void,
    ) {
      watch<{ session: ActiveSession | null }>(id, send, (listener, onError) =>
        open(owner).watchSession((session) => listener({ session }), onError),
      )
    },
    startSession(
      owner: TaskOwner,
      tool: SessionTool,
      occurrence: string | null,
      launch: { plan: PomodoroPlan; remember: boolean; basedOn: number } | null,
    ) {
      return open(owner).startSession({ tool, occurrence, ...launch })
    },
    adjustSession(owner: TaskOwner, session: string, minutes: number) {
      return open(owner).adjustSession(session, minutes)
    },
    changeSession(owner: TaskOwner, session: string, action: SessionAction) {
      return open(owner).changeSession(session, action)
    },
    saveSession(owner: TaskOwner) {
      return open(owner).saveSession()
    },
    /** The session of whatever space is open, for what shows it outside the window. */
    session: {
      /** Calls `listener`, the only one, with it now, after each change and as another space opens. */
      follow(listener: (read: { session: ActiveSession | null } | null) => void) {
        follower = listener
        followOpen()
      },
      /** Starts a tool without a task, a pomodoro by the general settings. */
      start: async (tool: SessionTool) => openTasks().startSession({ tool, occurrence: null }),
      change: async (session: string, action: SessionAction) =>
        openTasks().changeSession(session, action),
      adjust: async (session: string, minutes: number) =>
        openTasks().adjustSession(session, minutes),
      save: async () => openTasks().saveSession(),
    },
    /** Puts the session of the open space on a pause, as the user goes away. */
    async suspendSession() {
      await current?.tasks.suspendSession()
    },
    /** Watches the profile of the space under the renderer's watch `id`. */
    watchProfile(owner: TaskOwner, id: string, send: (profile: Profile | null) => void) {
      watch(id, send, (listener, onError) => open(owner).watchProfile(listener, onError))
    },
    setProfileName(owner: TaskOwner, name: string, basedOn?: number) {
      return open(owner).setProfileName(name, basedOn)
    },
    /** Watches the settings of the next pomodoros under the renderer's watch `id`. */
    watchPomodoroSettings(
      owner: TaskOwner,
      id: string,
      send: (settings: PomodoroSettings | null) => void,
    ) {
      watch(id, send, (listener, onError) => open(owner).watchPomodoroSettings(listener, onError))
    },
    resetCycle(owner: TaskOwner) {
      return open(owner).resetCycle()
    },
    savePomodoroPlan(owner: TaskOwner, plan: PomodoroPlan) {
      return open(owner).savePomodoroPlan(plan)
    },
    setPomodoroPlan(owner: TaskOwner, task: string, plan: PomodoroPlan | null, basedOn?: number) {
      return open(owner).setPomodoroPlan(task, plan, basedOn)
    },
    /** Watches the results of the time tools of `filter` under the renderer's watch `id`. */
    watchTimeResults(
      owner: TaskOwner,
      filter: TimeResultsFilter,
      id: string,
      send: (results: TimeResult[] | null) => void,
    ) {
      watch(id, send, (listener, onError) =>
        open(owner).watchTimeResults(filter, listener, onError),
      )
    },
    /** Watches «Отчёт» of a period under the renderer's watch `id`. */
    watchReport(
      owner: TaskOwner,
      request: ReportRequest,
      id: string,
      send: (report: TimeReport | null) => void,
    ) {
      watch(id, send, (listener, onError) => open(owner).watchReport(request, listener, onError))
    },
    /** Watches what the results wait for under the renderer's watch `id`. */
    watchResultsQueue(owner: TaskOwner, id: string, send: (queue: ResultsQueue | null) => void) {
      watch(id, send, (listener, onError) => open(owner).watchResultsQueue(listener, onError))
    },
    sendNow(owner: TaskOwner) {
      open(owner).sendNow()
    },
    readViewState(owner: TaskOwner) {
      return open(owner).readViewState()
    },
    saveViewState(owner: TaskOwner, change: Partial<ViewState>) {
      return open(owner).saveViewState(change)
    },
    createTask(
      owner: TaskOwner,
      input: {
        title: string
        day: string | null
        project: string | null
        labels: readonly string[]
      },
    ) {
      return open(owner).createTask(input)
    },
    addChild(owner: TaskOwner, parent: string, title: string) {
      return open(owner).addChild(parent, { title })
    },
    undoCreation(owner: TaskOwner, task: string) {
      return open(owner).undoCreation(task)
    },
    discardRefused(owner: TaskOwner, task: string) {
      return open(owner).discardRefused(task)
    },
    deleteTask(owner: TaskOwner, task: string, stopSession: boolean) {
      return open(owner).deleteTask(task, { stopSession })
    },
    restoreTask(owner: TaskOwner, task: string) {
      return open(owner).restoreTask(task)
    },
    setCompleted(owner: TaskOwner, occurrence: string, completed: boolean) {
      return open(owner).setCompleted(occurrence, completed)
    },
    setSkipped(owner: TaskOwner, occurrence: string, skipped: boolean) {
      return open(owner).setSkipped(occurrence, skipped)
    },
    setSchedule(owner: TaskOwner, occurrence: string, schedule: TaskSchedule, basedOn: BasedOn) {
      return open(owner).setSchedule(occurrence, schedule, basedOn)
    },
    moveTask(owner: TaskOwner, move: Pick<MovedOccurrence, 'occurrence' | 'from' | 'to'>) {
      return open(owner).moveTask(move)
    },
    undoMove(owner: TaskOwner, moved: MovedOccurrence) {
      return open(owner).undoMove(moved)
    },
    rename(owner: TaskOwner, task: string, title: string, basedOn?: number) {
      return open(owner).renameTask(task, title, basedOn)
    },
    setPriority(owner: TaskOwner, task: string, priority: TaskPriority | null) {
      return open(owner).setPriority(task, priority)
    },
    setNote(owner: TaskOwner, task: string, note: string | null, basedOn?: number) {
      return open(owner).setNote(task, note, basedOn)
    },
    setTaskProject(owner: TaskOwner, task: string, project: string | null) {
      return open(owner).setTaskProject(task, project)
    },
    createProject(owner: TaskOwner, name: string) {
      return open(owner).createProject({ name })
    },
    renameProject(owner: TaskOwner, project: string, name: string, basedOn?: number) {
      return open(owner).renameProject(project, name, basedOn)
    },
    setProjectColor(owner: TaskOwner, project: string, color: ProjectColor | null) {
      return open(owner).setProjectColor(project, color)
    },
    archiveProject(owner: TaskOwner, project: string) {
      return open(owner).archiveProject(project)
    },
    restoreProject(owner: TaskOwner, project: string) {
      return open(owner).restoreProject(project)
    },
    setTaskLabel(owner: TaskOwner, task: string, label: string, given: boolean) {
      return open(owner).setTaskLabel(task, label, given)
    },
    createLabel(owner: TaskOwner, name: string) {
      return open(owner).createLabel({ name })
    },
    renameLabel(owner: TaskOwner, label: string, name: string, basedOn?: number) {
      return open(owner).renameLabel(label, name, basedOn)
    },
    deleteLabel(owner: TaskOwner, label: string) {
      return open(owner).deleteLabel(label)
    },
    undoDeleteLabel(owner: TaskOwner, deleted: DeletedLabel) {
      return open(owner).undoDeleteLabel(deleted)
    },
    readDraft(owner: TaskOwner) {
      return open(owner).readDraft()
    },
    saveDraft(owner: TaskOwner, draft: TaskDraft) {
      return open(owner).saveDraft(draft)
    },
    deleteDraft(owner: TaskOwner) {
      return open(owner).deleteDraft()
    },
    createTaskFromDraft(owner: TaskOwner) {
      return open(owner).createTaskFromDraft()
    },
    /** Changes of the account that Focus has not accepted yet, for the sign-out warning. */
    unsentChanges(owner: TaskOwner) {
      return open(owner).unsentChanges()
    },
    /**
     * What the guest has for the account `owner`, and a move into it that has not ended; null without a guest.
     * The copy of what the account already has goes at once, and only if it cannot the user hears of it.
     */
    guestImport(owner: TaskOwner): Promise<GuestImportStatus | null> {
      return withGuest(owner, async (files) => {
        const status = await guestImportStatus(files)
        if (status.begun !== 'taken') return status
        try {
          await finishGuestImport(files)
        } catch (error) {
          console.error('Steady guest import', error)
          return status
        }
        return guestImportStatus(files)
      })
    },
    /** Moves what the guest has into the account `owner`, which the user has agreed to. */
    async importGuest(owner: TaskOwner) {
      const tasks = open(owner)
      await withGuest(owner, (files) =>
        importGuest({
          ...files,
          owner,
          newId: randomUUID,
          ready: () => untilFirstLoad(tasks),
        }),
      )
    },
    /** Takes the consent back after a failure; what the account already has goes from the guest all the same. */
    async leaveGuest(owner: TaskOwner) {
      await withGuest(owner, finishGuestImport)
    },
    /** Closes the open space unless it belongs to `owner`, as after signing in. */
    async keepOnly(owner: TaskOwner) {
      if (current && current.owner !== owner) await close()
    },
    unwatch(id: string) {
      watches.get(id)?.()
      watches.delete(id)
    },
    unwatchAll,
    close,
  }
}
