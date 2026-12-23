import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import type { Worker } from 'node:worker_threads'

import { PowerSyncDatabase } from '@powersync/node'
import type { Schema } from '@powersync/common'
import {
  guestTaskSchema,
  openAccountTasks,
  openGuestTasks,
  taskSchema,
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
  type PomodoroPlan,
  type PomodoroSettings,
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
  type Space = { owner: TaskOwner; tasks: TaskSpace; workers: Worker[] }
  let current: Space | null = null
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

  function open(owner: TaskOwner) {
    if (current?.owner === owner) return current.tasks
    void close().catch((error: unknown) => console.error('Steady task space close', error))
    const workers: Worker[] = []
    const tasks =
      owner === 'guest'
        ? openGuestTasks({
            database: database(join(profile, 'guest'), guestTaskSchema, workers),
            newId: randomUUID,
            monotonic,
          })
        : openAccountTasks({
            database: database(join(profile, 'accounts', owner), taskSchema, workers),
            owner,
            endpoint,
            newId: randomUUID,
            monotonic,
            ...session,
          })
    current = { owner, tasks, workers }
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

  function unwatchAll() {
    for (const stop of watches.values()) stop()
    watches.clear()
  }

  async function close() {
    unwatchAll()
    const closing = current
    current = null
    if (!closing) return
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
    /** Puts the session of the open space on a pause, as the user goes away. */
    async suspendSession() {
      await current?.tasks.suspendSession()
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
