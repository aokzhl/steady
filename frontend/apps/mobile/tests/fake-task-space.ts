import type {
  PomodoroPlan,
  ReportPlace,
  ResultsQueue,
  BasedOn,
  CalendarView,
  FirstLoad,
  LabelListItem,
  ListContext,
  ListFilter,
  ProfileDelivery,
  ProjectDelivery,
  ProjectListItem,
  Recurrence,
  TaskDetails,
  TaskDraft,
  TaskLabel,
  TaskOccurrence,
  TaskProject,
  TaskSchedule,
  TaskSpace,
  TimeResult,
  ViewModule,
  ViewState,
} from '@steady/task-sync'
import {
  asListItem,
  compareListed,
  isArchived,
  addDays,
  isDeleted,
  listCounts,
  listDays,
  listItems,
  type ListedOccurrence,
} from '@steady/task-sync/task-list'
import { labelNamed, withTaskLabel } from '@steady/task-sync/label'
import { listProject, noFilter, workingFilter } from '@steady/task-sync/list-filter'
import {
  activeSessionProblem,
  chosenProjectProblem,
  normalProjectName,
} from '@steady/task-sync/project'
import { normalProfileName, profileNameProblem } from '@steady/task-sync/profile'
import { normalNote } from '@steady/task-sync/task-note'
import { hasOpen, ofParent, restoreProblem } from '@steady/task-sync/subtask'
import { findTasks, searchKey } from '@steady/task-sync/task-search'
import {
  changedRule,
  firstSource,
  newRule,
  resumedRule,
  ruleOn,
  sameRepeat,
  storedRule,
} from '@steady/task-sync/recurrence'
import {
  childPlace,
  computedChild,
  computedOccurrence,
  currentOccurrence,
  isShown,
  occurrencePlace,
  occurrencesBetween,
  placeOf,
  repeatOf,
  undatedWeek,
  withoutLast,
  withSubtasks,
  type Series,
} from '@steady/task-sync/series'
import { createRecords } from '../../../packages/task-sync/model/space-snapshot.ts'
import { withTypedChild } from '@steady/task-sync/task-draft'
import {
  endedSeriesProblem,
  movedElsewhereProblem,
  movedMeanwhileProblem,
  seriesDayProblem,
  skipProblem,
  unknownRepeatProblem,
  weekDayProblem,
} from '@steady/task-sync/task-refusal'
import { isOutsideWeek, moveOf } from '@steady/task-sync/task-schedule'
import { timeReport } from '@steady/task-sync/time-report'
import {
  applyCommand,
  sessionBusyProblem,
  sessionOwnerProblem,
  sessionSkipProblem,
  type SessionCommand,
  type TimeSession,
  defaultPlan,
  firstAdjustment,
  shownSession,
  stageEnds,
  type SessionAction,
  type SessionTool,
} from '@steady/task-sync/time-session'
import { activeSecondsOf } from '@steady/task-sync/time-results'
import { firstView } from '@steady/task-sync/view-state'

/**
 * A task of a file; its note, which only the details show, comes with it, and a subtask has the
 * `taskId` of its parent. A repeating task has its `rule` and a UUID as its `taskId`; the days of it
 * something was done with are apart, with the same `taskId`. So are the marks of its subtasks, each `of`
 * the id of the day.
 */
type StoredTask = TaskOccurrence & {
  note?: string | null
  /** Its own pomodoro settings. */
  plan?: PomodoroPlan | null
  parentId?: string
  of?: string
  /** The moment a subtask was added; without it, before the series began. */
  addedAt?: string
  rule?: Recurrence
}

type FakeDatabase = { options: { database: { dbLocation: string } } }

/** The zone the tests run in: UTC in CI. */
const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/**
 * Stand-ins for the task spaces of the package, whose native SQLite files Jest cannot open. A
 * fake space keeps its tasks across reopening, as its file does, and lists them by the same rules
 * as the package.
 */
export const device = {
  /** The tasks of each file, by its location, in the order they were created. */
  files: new Map<string, StoredTask[]>(),
  /** The projects of each file, in the order they were created. */
  projects: new Map<string, TaskProject[]>(),
  /** The labels of each file, in the order they were created. */
  labels: new Map<string, TaskLabel[]>(),
  /** How far the changes of projects got; null as far as the tasks of their space. */
  projectDelivery: null as ProjectDelivery | null,
  /** The names of projects written, each with the revisions it was based on. */
  projectRenames: [] as { name: string; basedOn: number | undefined }[],
  /** The spaces opened on the files. */
  spaces: [] as {
    file: string
    closed: boolean
    publish: () => void
    fail: () => void
    settle: () => void
  }[],
  /** How far the first synchronization of an account got on this device. */
  firstLoad: 'loaded' as FirstLoad,
  /** The list the user left each file at. */
  places: new Map<string, ListContext>(),
  /** The module the user left each file at, and the place in its calendar. */
  modules: new Map<string, ViewModule>(),
  calendars: new Map<string, CalendarView>(),
  /** The tool «Фокус» was left at. */
  focusTools: new Map<string, SessionTool>(),
  /** The names of the profiles by the file. */
  names: new Map<string, string | null>(),
  /** Where «Отчёт» was left. */
  reports: new Map<string, ReportPlace>(),
  /** What narrowed it. */
  filters: new Map<string, ListFilter>(),
  /** The open chat with the Assistant of each file, and whether its account may use it. */
  chats: new Map<string, string | null>(),
  assistants: new Map<string, ViewState['assistant']>(),
  /** The tasks whose subtasks show in the lists of each file. */
  expanded: new Map<string, readonly string[]>(),
  /** The session of each file. */
  sessions: new Map<string, TimeSession>(),
  /** The session of each file that could not be written, on a pause in memory. */
  unsaved: new Map<string, TimeSession>(),
  /** What the pomodoros go by. */
  plan: defaultPlan as PomodoroPlan,
  /** The settings of the pomodoros are not read yet, or cannot be. */
  holdPlan: false,
  failPlan: false,
  /** The revision of the settings of every task in Focus, as the phone knows it. */
  planRevision: 1,
  /** The settings tasks were given, each with the revision it was based on. */
  plans: [] as { plan: PomodoroPlan | null; basedOn: number | undefined }[],
  /** The full pomodoros towards the long break. */
  cycles: new Map<string, number>(),
  /** The results of the time tools of each file, in the order they were saved. */
  results: new Map<string, TimeResult[]>(),
  /** What they wait for in every space. */
  resultsQueue: { waiting: 0, signInRequired: false, refused: 0 } as ResultsQueue,
  /** How many times «Повторить» was asked for. */
  sentNow: 0,
  /** The draft of «Новая задача» of each file. */
  drafts: new Map<string, TaskDraft>(),
  /** The revision of every title in Focus, as the phone knows it. */
  titleRevision: 1,
  /** The titles written, each with the revisions it was based on. */
  renames: [] as { title: string; basedOn: number | undefined }[],
  /** The revision of every schedule in Focus, as the phone knows it. */
  scheduleRevision: 1,
  /** The revision of every repeat in Focus, as the phone knows it. */
  ruleRevision: 1,
  /** The schedules written, each with the revisions it was based on. */
  schedules: [] as (TaskSchedule & { basedOn: BasedOn | undefined })[],
  /** The revision of every note in Focus, as the phone knows it. */
  noteRevision: 1,
  /** The notes written, each with the revisions it was based on. */
  notes: [] as { note: string | null; basedOn: number | undefined }[],
  /** The new names of projects and labels are written but not listed yet. */
  holdNames: false,
  /** The details of a task are not read yet, as from a slow disk. */
  holdDetails: false,
  /** The lists and the calendar are not read yet, as from a large file. */
  holdLists: false,
  /** Files opened now cannot be opened, as one another process locks. */
  failOpening: false,
  /** The results of a day cannot be read, while the last ones can. */
  failDay: false,
  /** The place cannot be kept. */
  failPlaces: false,
  /** The draft of «Новая задача» cannot be read. */
  failDraft: false,
  /** The next writes of any space fail, as a full disk or a locked file makes them. */
  failWrites: false,
  /** How many done tasks each request for the open screens asked for, in order. */
  asked: [] as (number | undefined)[],
  /** What was looked for, in order. */
  searches: [] as string[],
  /** Searches fail, as in a file that cannot be read. */
  failSearch: false,
  /** Searches answer after it, as in a large space. */
  searching: Promise.resolve(),
  /** Writes wait for it, as on a slow disk. */
  writing: Promise.resolve(),
  reset() {
    device.files = new Map()
    device.projects = new Map()
    device.labels = new Map()
    device.projectDelivery = null
    device.projectRenames = []
    device.spaces = []
    device.firstLoad = 'loaded'
    device.places = new Map()
    device.modules = new Map()
    device.calendars = new Map()
    device.filters = new Map()
    device.expanded = new Map()
    device.chats = new Map()
    device.assistants = new Map()
    device.sessions = new Map()
    device.unsaved = new Map()
    device.focusTools = new Map()
    device.names = new Map()
    device.plan = defaultPlan
    device.holdPlan = false
    device.failPlan = false
    device.planRevision = 1
    device.plans = []
    device.cycles = new Map()
    device.results = new Map()
    device.resultsQueue = { waiting: 0, signInRequired: false, refused: 0 }
    device.sentNow = 0
    device.reports = new Map()
    device.drafts = new Map()
    device.titleRevision = 1
    device.renames = []
    device.scheduleRevision = 1
    device.ruleRevision = 1
    device.schedules = []
    device.noteRevision = 1
    device.notes = []
    device.holdNames = false
    device.holdDetails = false
    device.holdLists = false
    device.failOpening = false
    device.failDay = false
    device.failPlaces = false
    device.failDraft = false
    device.failWrites = false
    device.asked = []
    device.searches = []
    device.failSearch = false
    device.searching = Promise.resolve()
    device.writing = Promise.resolve()
  },
}

/** The current day of the device. */
function today() {
  const now = new Date()
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-')
}

export function fakeSpace(database: unknown, created: StoredTask['delivery']): TaskSpace {
  const file = (database as FakeDatabase).options.database.dbLocation
  const watches = new Map<() => unknown, ((error: Error) => void) | undefined>()
  const projects = () => device.projects.get(file) ?? []
  const projectOf = (id: string | null | undefined) =>
    projects().find((project) => project.id === id) ?? null
  const deletedLabels: TaskLabel[] = []
  const labels = () => device.labels.get(file) ?? []
  const labelsOf = (ids: readonly string[]) => labels().filter(({ id }) => ids.includes(id))
  /** A kept occurrence as one of its series, whose rule may have changed since. */
  const placedNow = (task: StoredTask): StoredTask => {
    const source = task.series ?? task.ended
    const rule = device.files
      .get(file)
      ?.find((each) => each.rule && each.taskId === task.taskId)?.rule
    return source && rule && !task.rule ? placeOf(storedRule(rule), source, task) : task
  }
  /** The tasks with their projects and labels as those are now. */
  const tasks = () =>
    (device.files.get(file) ?? []).map(placedNow).map((task) => ({
      ...task,
      ...(task.project ? { project: projectOf(task.project.id) } : {}),
      ...(task.labels ? { labels: labelsOf(task.labels.map(({ id }) => id)) } : {}),
    }))
  /** The tasks with what shows around them: a subtask as its parent has it, a task with its subtasks. */
  const shown = () => {
    const all = tasks()
    return all.map((task, index) => {
      const parent = all.find(({ id, taskId }) =>
        task.of ? id === task.of : taskId === task.parentId,
      )
      const children = all.filter(
        (each) =>
          each.parentId === task.taskId &&
          each.of === (repeats(task.taskId) ? task.id : undefined) &&
          !isDeleted(each),
      )
      return {
        ...(parent
          ? ofParent(task, parent)
          : { ...task, children: children.map((child) => ofParent(child, task)) }),
        createdAt: String(index).padStart(6, '0'),
      }
    })
  }
  const repeats = (taskId: string | undefined) =>
    tasks().some((task) => task.rule && task.taskId === taskId)
  /** The subtasks of a repeating task apart from its days. */
  const subtasksOf = (taskId: string) =>
    shown()
      .filter((task) => task.parentId === taskId && !task.of)
      .map((task) => ({
        ...task,
        deletedAt: tasks().find(({ id }) => id === task.id)!.deletedAt ?? null,
        createdAt: task.addedAt ?? null,
      }))
  const deletedAlone = (task: TaskOccurrence) =>
    isDeleted(tasks().find(({ id }) => id === task.id) ?? task)
  /** The rows of the lists: a subtask has one of its own only once it was deleted by itself. */
  const stored = () =>
    shown().filter((task) => !repeats(task.parentId) && (!task.parent || deletedAlone(task)))
  type Listed = StoredTask & { createdAt: string }
  /** The one-off tasks of the lists, and the repeating ones with the days of them that are kept. */
  const listed = (): { tasks: Listed[]; series: Series<Listed>[] } => {
    const all = stored()
    const ofSeries = (task: Listed) => !task.rule && (task.series ?? task.ended) != null
    const parted = all.flatMap((task) => {
      const { rule } = task
      const kept = all.filter((each) => ofSeries(each) && each.taskId === task.taskId)
      const subtasks = rule ? subtasksOf(task.taskId) : []
      return rule ? [withoutLast({ task, rule, kept, subtasks })] : []
    })
    return {
      tasks: [
        ...all.filter((task) => !task.rule && !ofSeries(task)),
        ...parted.flatMap(({ last }) => last),
      ],
      series: parted.map(({ series }) => series),
    }
  }
  /** An occurrence by its id: a stored one, or a day of a repeating task. */
  const occurrenceOf = (id: string): StoredTask | undefined => {
    const kept = shown().find((task) => task.id === id)
    const child = childPlace(id)
    if (!kept && child) {
      const parent = occurrenceOf(child.parent)
      const task = parent && subtasksOf(parent.taskId).find(({ taskId }) => taskId === child.task)
      return task && { ...computedChild(task, parent), of: parent.id }
    }
    const place = occurrencePlace(id)
    const series = listed().series.find(({ task }) => task.taskId === (kept?.taskId ?? place?.task))
    const occurrence = kept ?? (place && series ? computedOccurrence(series, place) : undefined)
    return occurrence && series ? withSubtasks(series, occurrence) : occurrence
  }
  const space = {
    file,
    closed: false,
    publish() {
      for (const show of watches.keys()) show()
    },
    /** The file cannot be read any more, as on a broken disk. */
    fail() {
      for (const onError of watches.values()) onError?.(new Error('disk I/O error'))
    },
    /** Ends the stages of the session that are over, as the package does at their ends and as it opens. */
    settle() {
      const session = device.sessions.get(file)
      if (!session || space.closed) return
      carryOut({ name: 'settle' }, Date.now())
      if (device.sessions.get(file) !== session) space.publish()
    },
  }
  device.spaces.push(space)
  space.settle()
  // As in the package, a space whose file did not open never recovers by itself: its watches
  // report the failure and its commands are refused.
  const unopened = device.failOpening
  function assertOpened() {
    if (space.closed) throw new Error('Пространство задач закрыто.')
    if (unopened) throw new Error('database is locked')
  }
  function watch(show: () => unknown, onError?: (error: Error) => void) {
    if (unopened) {
      void Promise.resolve().then(() => onError?.(new Error('database is locked')))
      return () => {}
    }
    watches.set(show, onError)
    show()
    return () => watches.delete(show)
  }
  async function write(change: (tasks: StoredTask[]) => StoredTask[]) {
    await device.writing
    assertOpened()
    if (device.failWrites) throw new Error('database is locked')
    device.files.set(file, change(tasks()))
    space.publish()
  }
  /** As in the package, a deleted task and one of an archived project take only a restoration. */
  const changed = (task: StoredTask, patch: Partial<StoredTask>) => {
    const seen = shown().find(({ id }) => id === task.id) ?? task
    if (isDeleted(seen) && !('deletedAt' in patch)) throw new Error('Задача удалена.')
    if (isArchived(seen) && patch.deletedAt !== null) throw new Error('Проект в архиве.')
    if (patch.deletedAt === null && restoreProblem(seen)) throw new Error(restoreProblem(seen)!)
    if (seen.parent && ['project', 'priority', 'scheduledOn'].some((field) => field in patch))
      throw new Error('Это задаёт родитель.')
    return { ...task, ...patch }
  }
  const update = (id: string, patch: Partial<StoredTask>) =>
    write((all) => all.map((task) => (task.id === id ? changed(task, patch) : task)))
  /** The first change of a day of a repeating task keeps the day. */
  async function updateOccurrence(id: string, patch: Partial<StoredTask>) {
    const occurrence = occurrenceOf(id)
    if (!occurrence || tasks().some((task) => task.id === id)) return update(id, patch)
    if (occurrence.of) await updateOccurrence(occurrence.of, {})
    const { rule: _rule, ...day } = occurrence
    await write((all) => [...all, changed(day, patch)])
  }
  /** The project a task goes to; an archived one takes none. */
  function takingTasks(project: string | null) {
    const delivery = created as ProjectDelivery
    const known = projects().map((each) => ({ ...each, delivery }))
    const problem = chosenProjectProblem(project, known)
    if (problem) throw new Error(problem)
    return projectOf(project)
  }
  async function updateProject(id: string, patch: Partial<TaskProject>) {
    await write((all) => all)
    device.projects.set(
      file,
      projects().map((project) => (project.id === id ? { ...project, ...patch } : project)),
    )
    space.publish()
  }
  async function updateLabels(changed: TaskLabel[]) {
    await write((all) => all)
    device.labels.set(file, changed)
    space.publish()
  }
  const newTask = (
    title: string,
    day: string | null,
    {
      priority = null,
      note = null,
      project = null,
      labels = [],
      plannedTime = null,
    }: Partial<TaskDraft> = {},
    after = 0,
  ): StoredTask => ({
    id: `${file}#${tasks().length + after + 1}`,
    // The ids of the days of a repeating task come from a real UUID.
    taskId: '6f0f4f0e-2d6c-4c0e-9b57-' + String(tasks().length + after + 1).padStart(12, '0'),
    title: title.trim(),
    priority,
    project: takingTasks(project),
    labels: labelsOf(labels),
    completed: false,
    delivery: created,
    scheduledOn: day,
    plannedTime,
    completedAt: null,
    note: normalNote(note),
  })
  const updateRule = (taskId: string, rule: Recurrence) =>
    write((all) =>
      all.map((task) => (task.rule && task.taskId === taskId ? changed(task, { rule }) : task)),
    )
  /** As in the package, the occurrence to show once the lists leave this one out; else null. */
  function goesOnWith(id: string, { past }: { past: boolean }) {
    const occurrence = occurrenceOf(id)
    if (!occurrence?.series || occurrence.completed) return null
    const { on, period } = occurrence.series
    const end = period === 'week' ? addDays(on, 6) : (occurrence.scheduledOn ?? on)
    if (isShown(occurrence) && (past || end >= today())) return null
    const series = listed().series.find(({ task }) => task.taskId === occurrence.taskId)!
    return currentOccurrence(series, past && on > today() ? on : today())
  }
  /** A new day of an occurrence of a series, and a new rule from it on. */
  async function changeSeries(occurrence: StoredTask, { day, plannedTime, repeat }: TaskSchedule) {
    const { id, taskId } = occurrence
    const series = occurrence.series!
    const planned = occurrence.scheduledOn ?? null
    if (day === null && series.period === 'day') throw new Error(seriesDayProblem)
    if (day !== null && day !== planned && isOutsideWeek(day, { series }))
      throw new Error(weekDayProblem)
    const current = repeatOf(occurrence)
    const next = repeat === undefined ? current : repeat
    const changes = plannedTime !== (occurrence.plannedTime ?? null) || !sameRepeat(next, current)
    if (changes && !next && !current)
      throw new Error(
        ruleOn(series.rule, series).unread ? unknownRepeatProblem : endedSeriesProblem,
      )
    if (changes)
      await updateRule(
        taskId,
        changedRule(series.rule, series, { repeat: next, time: plannedTime }),
      )
    if (changes && !next && occurrence.skipped) await updateOccurrence(id, { skipped: false })
    if (day !== planned) await updateOccurrence(id, { scheduledOn: day })
    return changes ? goesOnWith(id, { past: true }) : null
  }
  /** The schedule of the last occurrence of a series that ended, which is a one-off task. */
  async function changeLast(occurrence: StoredTask, { day, plannedTime, repeat }: TaskSchedule) {
    const { id, taskId, completed } = occurrence
    const { rule, period, on } = occurrence.ended!
    if (repeat && day !== null) {
      await updateRule(taskId, resumedRule(rule, day, { repeat, time: plannedTime }))
      if (!completed) await updateOccurrence(id, { scheduledOn: period === 'day' ? on : null })
      return goesOnWith(id, { past: false })
    }
    if (plannedTime !== ruleOn(rule, { period, on }).time)
      await updateRule(taskId, [...rule.slice(0, -1), { ...rule.at(-1)!, time: plannedTime }])
    await updateOccurrence(id, { scheduledOn: day })
    return null
  }
  /**
   * The task `id` becomes a series from `day` on. As in the package, its occurrence stays as the one of
   * the first day, and another one is returned if the lists leave that one out.
   */
  async function beginSeries(id: string, rule: Recurrence) {
    const task = shown().find((each) => each.id === id)!
    const source = firstSource(rule)!
    const first = {
      scheduledOn: source.period === 'day' ? source.on : null,
      plannedTime: rule[0]!.time,
      series: { ...source, rule },
    }
    await write((all) =>
      all.flatMap((each) =>
        each.id === id
          ? [
              changed(each, first),
              { ...each, id: id + '#series', completed: false, completedAt: null, rule },
            ]
          : each.parentId === task.taskId
            ? // Its mark is the one of the first day.
              [
                { ...each, of: id },
                { ...each, id: each.id + '#', completed: false, completedAt: null },
              ]
            : [each],
      ),
    )
    return goesOnWith(id, { past: false })
  }
  /** As in the package: a command changes the session and saves what it leaves at once. */
  function carryOut(command: SessionCommand, at: number) {
    const before = device.sessions.get(file) ?? null
    const cycle = device.cycles.get(file) ?? 0
    const { session, result, ...left } = applyCommand(before, command, at, { cycle })
    device.cycles.set(file, left.cycle)
    if (session) device.sessions.set(file, session)
    else device.sessions.delete(file)
    if (result)
      device.results.set(file, [
        ...(device.results.get(file) ?? []),
        {
          ...result,
          title: titleOf(before!),
          id: result.session,
          activeSeconds: activeSecondsOf(result.segments),
          refused: null,
          delivery: { state: 'local' },
        },
      ])
  }
  /** The pomodoro settings a task has of its own. */
  const planOf = (taskId: string | undefined) =>
    tasks().find((task) => task.taskId === taskId)?.plan ?? null
  const titleOf = ({ owner, title }: TimeSession) =>
    (owner && occurrenceOf(owner.occurrence)?.title) ?? title
  /** The title of the task of a subtask with the session, and the project it is in. */
  function shownOwner() {
    const { owner } = device.sessions.get(file) ?? {}
    const of = owner && occurrenceOf(owner.occurrence)
    return { parentTitle: of?.parent?.title ?? null, project: of?.project?.id ?? null }
  }
  /** Changes the session with this id; the time counts until the command, however long it is written. */
  const changeSession = (id: string, name: SessionAction | 'settle') => commandSession(id, { name })
  async function commandSession(
    id: string,
    command: { name: SessionAction | 'settle' } | { name: 'adjust'; minutes: number },
  ) {
    const at = Date.now()
    const before = device.unsaved.get(file) ?? device.sessions.get(file)
    try {
      await write((all) => all)
    } catch (error) {
      if (before?.id === id) {
        const paused = applyCommand(before, { name: 'pause' }, at).session
        if (paused) device.unsaved.set(file, paused)
        space.publish()
      }
      throw error
    }
    if (before?.id !== id) return
    device.sessions.set(file, before)
    device.unsaved.delete(file)
    carryOut(command, at)
    if (command.name === 'adjust') adjustment = command.minutes
    space.publish()
  }
  /** The last change of what is left, while the app runs. */
  let adjustment = firstAdjustment
  const updateTask = (taskId: string, patch: Partial<StoredTask>) =>
    write((all) => all.map((task) => (task.taskId === taskId ? changed(task, patch) : task)))
  /** The task is gone for good with its subtasks. */
  const removed = (taskId: string) =>
    write((all) => all.filter((task) => task.taskId !== taskId && task.parentId !== taskId))
  /** An occurrence as its details read it; null once it is gone. */
  function detailsOf(id: string): TaskDetails | null {
    const task = occurrenceOf(id)
    const { delivery } = task ?? {}
    return task && delivery
      ? {
          priority: null,
          project: null,
          labels: [],
          scheduledOn: null,
          plannedTime: null,
          completedAt: null,
          deletedAt: null,
          skipped: false,
          series: null,
          ended: null,
          note: null,
          pomodoroPlan: task.plan ?? null,
          parentPlan: planOf(task.parent?.taskId),
          parent: null,
          children: [],
          ...task,
          deliveries: {
            title: delivery,
            priority: delivery,
            note: delivery,
            project: delivery,
            labels: delivery,
            schedule: delivery,
            recurrence: delivery,
            pomodoro_plan: delivery,
            deleted: delivery,
            completed: delivery,
          },
          revisions: {
            title: device.titleRevision,
            schedule: device.scheduleRevision,
            recurrence: device.ruleRevision,
            note: device.noteRevision,
            pomodoroPlan: device.planRevision,
          },
        }
      : null
  }
  const projectItems = () =>
    projects().map((project) => ({
      ...project,
      open: listItems({ project: project.id }, '', listed().tasks, noFilter, listed().series)
        .length,
      delivery: device.projectDelivery ?? (created as ProjectDelivery),
      revisions: { name: 1 },
    }))
  const labelItems = () =>
    labels().map((label) => ({
      ...label,
      delivery: created as ProjectDelivery & { state: 'local' },
      revisions: { name: 1 },
    }))
  /** The projects and the labels as they were listed last. */
  let named: { projects: ProjectListItem[]; labels: LabelListItem[] } | null = null
  const listOf = (list: ListContext, today: string, filter: ListFilter) => {
    const working = workingFilter(filter, list, labels(), projectOf(listProject(list)))
    const { tasks, series } = listed()
    return listItems(list, today, tasks, working, series)
  }
  /** The tasks of the days of a period, and the ones without a day. */
  const periodOf = ({ from, through }: { from: string; through: string }, today: string) => {
    const { tasks, series } = listed()
    const planned = [
      ...tasks.filter(({ scheduledOn }) => scheduledOn! >= from && scheduledOn! <= through),
      ...series.flatMap((each) =>
        occurrencesBetween(each, from, through).map((day) => withSubtasks(each, day)),
      ),
    ].filter((task) => !isDeleted(task) && (task.completed || !isArchived(task)))
    const items = (all: ListedOccurrence[]) =>
      all.sort(compareListed).map((each) => asListItem('all', today, each))
    const isUndated = (task: ListedOccurrence) =>
      !task.scheduledOn && !isDeleted(task) && !isArchived(task) && hasOpen(task)
    const weeks = series.flatMap((each) =>
      [undatedWeek(each, today) ?? []].flat().map((day) => withSubtasks(each, day)),
    )
    return {
      planned: items(planned),
      undated: items(tasks.filter(isUndated)),
      week: items(weeks.filter(isUndated)),
    }
  }
  /** The phone has no Assistant yet. */
  const noAssistant = async (): Promise<never> => {
    throw new Error('Ассистента на телефоне ещё нет.')
  }
  return {
    readAssignable: noAssistant,
    readCatalog: noAssistant,
    findTasks: noAssistant,
    readTasks: noAssistant,
    readReport: noAssistant,
    /** Here a reference is the `taskId`: a day of a series is the business of the package. */
    watchTasks: (references, listener, onError) =>
      watch(
        () =>
          listener(
            references.map((reference) => {
              const id = tasks().find(({ taskId }) => taskId === String(reference))?.id
              const details = id === undefined ? null : detailsOf(id)
              const item = details && asListItem('all', today(), details)
              return item && { item, note: details.note, childNotes: [] }
            }),
          ),
        onError,
      ),
    checkChange: noAssistant,
    showChange: noAssistant,
    readProposal: noAssistant,
    applyProposal: noAssistant,
    declineProposal: noAssistant,
    undoProposal: noAssistant,
    keepTold: noAssistant,
    async createTask({ title, day, project = null, labels = [] }) {
      const task = newTask(title, day, { project, labels })
      await write((all) => [...all, task])
      return task
    },
    async addChild(parentId, { title }) {
      const parent = shown().find(({ taskId }) => taskId === parentId)
      if (!parent || parent.parent) throw new Error('Подзадачи есть только у задачи.')
      changed(parent, {})
      const addedAt = new Date().toISOString()
      const child = { ...newTask(title, null), parentId, addedAt }
      await write((all) => [...all, child])
      const series = listed().series.find(({ task }) => task.taskId === parentId)
      return series
        ? computedChild(child, currentOccurrence(series, today()))
        : ofParent(child, parent)
    },
    async searchTasks(search) {
      assertOpened()
      if (device.failSearch) throw new Error('database is locked')
      device.searches.push(search.query)
      const answer = findTasks(
        {
          ...search,
          filter: workingFilter(
            search.filter,
            search.list,
            labels(),
            projectOf(listProject(search.list)),
          ),
        },
        listed().tasks,
        (taskId) => {
          const task = tasks().find((each) => each.taskId === taskId)
          return { title: searchKey(task?.title ?? ''), note: searchKey(task?.note ?? '') }
        },
        listed().series,
      )
      await device.searching
      return answer
    },
    watchSearched: (listener, onError) => watch(listener, onError),
    async undoCreation(taskId) {
      const working = device.sessions.get(file)?.owner?.task
      if (
        tasks().some(
          (task) => task.taskId === working && [task.taskId, task.parentId].includes(taskId),
        )
      )
        throw new Error(sessionOwnerProblem)
      await removed(taskId)
    },
    discardRefused: removed,
    async setCompleted(id, completed) {
      const at = Date.now()
      await updateOccurrence(id, {
        completed,
        completedAt: completed ? new Date().toISOString() : null,
        skipped: false,
      })
      if (!completed || device.sessions.get(file)?.owner?.occurrence !== id) return
      carryOut({ name: 'completeOwner' }, at)
      space.publish()
    },
    async setSkipped(id, skipped) {
      if (occurrenceOf(id)?.series?.period !== 'week') throw new Error(skipProblem)
      const { owner } = device.sessions.get(file) ?? {}
      if (skipped && [owner?.occurrence, owner?.parent?.occurrence].includes(id))
        throw new Error(sessionSkipProblem)
      await updateOccurrence(id, {
        skipped,
        ...(skipped ? { completed: false, completedAt: null } : {}),
      })
    },
    async setNote(taskId, note, basedOn) {
      await updateTask(taskId, { note: normalNote(note) })
      device.notes.push({ note, basedOn })
    },
    async setSchedule(id, { day, plannedTime, repeat }, basedOn) {
      const occurrence = occurrenceOf(id)
      if (day === null && plannedTime !== null && !occurrence?.series)
        throw new Error('Время без дня.')
      const written = { day, plannedTime, ...(repeat === undefined ? {} : { repeat }) }
      const next = occurrence?.series
        ? await changeSeries(occurrence, written)
        : occurrence?.ended
          ? await changeLast(occurrence, written)
          : repeat && day !== null
            ? await beginSeries(id, newRule(day, repeat, plannedTime))
            : (await update(id, { scheduledOn: day, plannedTime }), null)
      device.schedules.push({ ...written, basedOn })
      return next
    },
    async moveTask({ occurrence, from, to }) {
      const task = occurrenceOf(occurrence)
      if (!task || (task.scheduledOn ?? null) !== from) throw new Error(movedMeanwhileProblem)
      if (to === null && task.series?.period === 'day') throw new Error(seriesDayProblem)
      if (to !== null && isOutsideWeek(to, { series: task.series ?? null }))
        throw new Error(weekDayProblem)
      const moved = moveOf(task, to)
      await update(occurrence, {
        scheduledOn: to,
        ...(moved.plannedTime === undefined ? {} : { plannedTime: null }),
      })
      return moved
    },
    async undoMove({ occurrence, from, to, plannedTime }) {
      if ((occurrenceOf(occurrence)?.scheduledOn ?? null) !== to)
        throw new Error(movedElsewhereProblem)
      await update(occurrence, {
        scheduledOn: from,
        ...(plannedTime === undefined ? {} : { plannedTime }),
      })
      return goesOnWith(occurrence, { past: true })
    },
    setPlannedTime: (id, minutes) => update(id, { plannedTime: minutes }),
    async renameTask(taskId, title, basedOn) {
      await updateTask(taskId, { title: title.trim() })
      device.renames.push({ title, basedOn })
    },
    setPriority: (taskId, priority) => updateTask(taskId, { priority }),
    async setPomodoroPlan(taskId, plan, basedOn) {
      await updateTask(taskId, { plan })
      device.plans.push({ plan, basedOn })
    },
    async savePomodoroPlan(plan) {
      await write((all) => all)
      device.plan = plan
      space.publish()
    },
    setTaskProject: async (taskId, project) =>
      updateTask(taskId, { project: takingTasks(project) }),
    async setTaskLabel(taskId, id, given) {
      const [label] = labelsOf([id])
      await write((all) =>
        all.map((task) =>
          task.taskId === taskId && label
            ? changed(task, { labels: withTaskLabel(task.labels ?? [], label, given) })
            : task,
        ),
      )
    },
    async createLabel({ name, color = null }) {
      const known = labelNamed(labels(), name)
      if (known) return known
      const label = {
        id: `${file}#label-${labels().length + 1}`,
        name: name.trim(),
        color,
        createdAt: String(labels().length).padStart(6, '0'),
      }
      await updateLabels([...labels(), label])
      return label
    },
    renameLabel: (id, name) =>
      updateLabels(labels().map((label) => (label.id === id ? { ...label, name } : label))),
    async deleteLabel(id) {
      const labelled = tasks().filter((task) => task.labels?.some((label) => label.id === id))
      deletedLabels.push(...labelsOf([id]))
      await updateLabels(labels().filter((label) => label.id !== id))
      return { label: id, tasks: labelled.map(({ taskId }) => taskId) }
    },
    async undoDeleteLabel({ label: id, tasks: labelled }) {
      const restored = deletedLabels.filter((label) => label.id === id)
      await updateLabels([...labels(), ...restored])
      await write((all) =>
        all.map((task) =>
          labelled.includes(task.taskId)
            ? { ...task, labels: [...(task.labels ?? []), ...restored] }
            : task,
        ),
      )
    },
    async createProject({ name, color = null }) {
      await write((all) => all)
      const project = {
        id: `${file}#project-${projects().length + 1}`,
        name: normalProjectName(name),
        color,
        archived: false,
        createdAt: String(projects().length).padStart(6, '0'),
      }
      device.projects.set(file, [...projects(), project])
      space.publish()
      return project
    },
    async renameProject(id, name, basedOn) {
      await updateProject(id, { name: normalProjectName(name) })
      device.projectRenames.push({ name, basedOn })
    },
    setProjectColor: (id, color) => updateProject(id, { color }),
    async archiveProject(id) {
      if (shownOwner().project === id) throw new Error(activeSessionProblem)
      return updateProject(id, { archived: true })
    },
    restoreProject: (id) => updateProject(id, { archived: false }),
    async deleteTask(taskId, { stopSession = false } = {}) {
      const { owner } = device.sessions.get(file) ?? {}
      const working = owner?.task === taskId || owner?.parent?.task === taskId
      if (working && !stopSession) throw new Error(sessionOwnerProblem)
      await updateTask(taskId, { deletedAt: new Date().toISOString() })
      if (working) carryOut({ name: 'stop' }, Date.now())
      space.publish()
    },
    restoreTask: (taskId) => updateTask(taskId, { deletedAt: null }),
    watchTask: (id, listener, onError) =>
      watch(() => {
        if (device.holdDetails) return
        listener(detailsOf(id))
      }, onError),
    watchOpenTasks: (today, listener, onError) =>
      watch(() => {
        if (!device.holdLists) listener(listOf('all', today, noFilter))
      }, onError),
    watchSpace({ today, list, period, occurrence }, listener, onError) {
      if (list) device.asked.push(list.most)
      let isWatched = true
      const show = () => {
        if (device.holdLists || (device.holdDetails && occurrence !== null)) return
        if (!device.holdNames) named = { projects: projectItems(), labels: labelItems() }
        if (named === null) return
        const records = createRecords()
        const shown = occurrence === null ? null : detailsOf(occurrence)
        const { tasks: all, series } = listed()
        const found = list && listOf(list.list, today, list.filter)
        // Only the done ones are read in parts.
        const isDone = list && listDays(list.list, today, list.filter).completed !== null
        const most = (isDone && list.most) || Infinity
        const rows = found && records.place(found.slice(0, most))
        const month = period && periodOf(period, today)
        const calendar = month && {
          planned: records.place(month.planned),
          undated: records.place(month.undated),
          week: records.place(month.week),
        }
        const details = shown && {
          ...{ id: shown.id, note: shown.note, deliveries: shown.deliveries },
          ...{ pomodoroPlan: shown.pomodoroPlan, parentPlan: shown.parentPlan },
          revisions: shown.revisions,
          subtasks: records.place([asListItem('all', today, shown)])[0]!.children,
        }
        listener({
          ...named,
          ...records.all,
          ...{ list: rows, calendar, details },
          hasMore: found !== null && found.length > most,
          counts: listCounts(today, all, series),
          empty: tasks().every(isDeleted),
        })
      }
      // The file is read anew in a transaction of its own, which ends after the command that wrote it.
      const stop = watch(async () => {
        for (let ticks = 0; ticks < 20; ticks += 1) await Promise.resolve()
        if (isWatched && watches.size > 0) show()
      }, onError)
      return () => {
        isWatched = false
        stop()
      }
    },
    // Only an account loads its tasks from Focus.
    watchFirstLoad: (listener, onError) =>
      watch(() => listener(created.state === 'local' ? 'loaded' : device.firstLoad), onError),
    watchSession(listener, onError) {
      let told: string | undefined
      return watch(() => {
        const unsaved = device.unsaved.has(file)
        const session = device.unsaved.get(file) ?? device.sessions.get(file) ?? null
        const shown = session && { ...session, title: titleOf(session) }
        // A change of something else tells nothing new of it.
        const of = shownOwner()
        const next = JSON.stringify([shown, of, unsaved, device.cycles.get(file) ?? 0, adjustment])
        if (next === told) return
        told = next
        listener(
          shown &&
            shownSession(shown, { title: shown.title, ...of, at: Date.now(), unsaved, adjustment }),
        )
      }, onError)
    },
    watchTimeResults: ({ task, from, until, limit }, listener, onError) =>
      watch(() => {
        if (device.failDay && from !== undefined)
          return void Promise.resolve().then(() => onError?.(new Error('disk I/O error')))
        listener(
          (device.results.get(file) ?? [])
            .filter(({ owner }) => task === undefined || owner?.task === task)
            .filter(
              ({ startedAt, endedAt }) => endedAt > (from ?? '') && startedAt < (until ?? '9'),
            )
            .reverse()
            .slice(0, limit),
        )
      }, onError),
    watchReport: (request, listener, onError) =>
      watch(() => {
        if (device.failDay)
          return void Promise.resolve().then(() => onError?.(new Error('disk I/O error')))
        const results = device.results.get(file) ?? []
        const all = shown().map(({ project, labels, parent, ...task }) => ({
          ...task,
          above: parent ? { task: parent.taskId, title: parent.title } : null,
          project: project?.id ?? null,
          labels: (labels ?? []).map(({ id }) => id),
        }))
        listener(
          timeReport(request, {
            results,
            marks: all.flatMap(({ completed, completedAt, above, ...task }) =>
              completed && completedAt
                ? { ...task, parent: above?.title ?? null, completedAt, timeZone: null }
                : [],
            ),
            tasks: new Map(
              all.map(({ taskId, title, above, project, labels }) => [
                taskId,
                { title, parent: above, project, labels },
              ]),
            ),
            projects: new Map((device.projects.get(file) ?? []).map((each) => [each.id, each])),
            labels: new Set((device.labels.get(file) ?? []).map(({ id }) => id)),
            hasHistory: results.length > 0,
            timeZone: deviceZone(),
          }),
        )
      }, onError),
    watchResultsQueue: (listener, onError) => watch(() => listener(device.resultsQueue), onError),
    sendNow() {
      device.sentNow += 1
    },
    async startSession({ tool, occurrence, plan, remember, basedOn }) {
      const at = Date.now()
      await write((all) => all)
      if (device.sessions.has(file)) throw new Error(sessionBusyProblem)
      if (occurrence !== null) await updateOccurrence(occurrence, {})
      const task = occurrence === null ? null : occurrenceOf(occurrence)!
      const parent = task?.parent ?? null
      const owner = task && {
        task: task.taskId,
        occurrence: task.id,
        parent: parent && { task: parent.taskId, occurrence: parent.id },
        source: null,
      }
      const id = `session-${(device.results.get(file) ?? []).length + 1}`
      const title = task?.title ?? null
      const start = { name: 'start', id, owner, title, timeZone: deviceZone() } as const
      if (plan && remember && task) {
        await updateTask(task.taskId, { plan })
        device.plans.push({ plan, basedOn })
      }
      const own = plan ?? planOf(task?.taskId) ?? planOf(task?.parent?.taskId) ?? device.plan
      carryOut(tool === 'pomodoro' ? { ...start, tool, plan: own } : { ...start, tool }, at)
      space.publish()
    },
    changeSession,
    adjustSession: (id, minutes) => commandSession(id, { name: 'adjust', minutes }),
    async saveSession() {
      const unsaved = device.unsaved.get(file)
      if (unsaved) await changeSession(unsaved.id, 'settle')
    },
    async suspendSession() {
      const session = device.sessions.get(file)
      if (session?.running) await changeSession(session.id, 'pause')
    },
    async checkpointSession() {
      space.settle()
    },
    stageEnds(most) {
      const session = device.sessions.get(file)
      return session ? stageEnds(session, { cycle: device.cycles.get(file) ?? 0 }, most) : []
    },
    async resetCycle() {
      device.cycles.set(file, 0)
      space.publish()
    },
    watchProfile: (listener, onError) =>
      watch(
        () =>
          listener({
            name: device.names.get(file) ?? null,
            delivery: created as ProfileDelivery,
            revision: 1,
          }),
        onError,
      ),
    async setProfileName(name) {
      const problem = profileNameProblem(name)
      if (problem) throw new Error(problem)
      await write((all) => all)
      device.names.set(file, normalProfileName(name))
      space.publish()
    },
    watchPomodoroSettings(listener, onError) {
      let told: string | undefined
      return watch(() => {
        if (device.holdPlan) return
        if (device.failPlan)
          return void Promise.resolve().then(() => onError?.(new Error('disk I/O error')))
        const settings = { plan: device.plan, cycle: device.cycles.get(file) ?? 0 }
        // Its own table changes with nothing else.
        if (JSON.stringify(settings) === told) return
        told = JSON.stringify(settings)
        listener(settings)
      }, onError)
    },
    pauseSession: (id) => changeSession(id, 'pause'),
    resumeSession: (id) => changeSession(id, 'resume'),
    stopSession: (id) => changeSession(id, 'stop'),
    async readViewState() {
      assertOpened()
      return {
        ...firstView,
        module: device.modules.get(file) ?? firstView.module,
        calendar: device.calendars.get(file) ?? firstView.calendar,
        focusTool: device.focusTools.get(file) ?? firstView.focusTool,
        report: device.reports.get(file) ?? firstView.report,
        list: device.places.get(file) ?? firstView.list,
        filter: device.filters.get(file) ?? firstView.filter,
        expanded: device.expanded.get(file) ?? firstView.expanded,
        chat: device.chats.get(file) ?? null,
        assistant: device.assistants.get(file) ?? null,
      }
    },
    async saveViewState({ module, list, filter, expanded, calendar, focusTool, report, ...more }) {
      assertOpened()
      if (device.failPlaces) throw new Error('database is locked')
      if (module !== undefined) device.modules.set(file, module)
      if (calendar !== undefined) device.calendars.set(file, calendar)
      if (focusTool !== undefined) device.focusTools.set(file, focusTool)
      if (report !== undefined) device.reports.set(file, report)
      if (list !== undefined) device.places.set(file, list)
      if (filter !== undefined) device.filters.set(file, filter)
      if (expanded !== undefined) device.expanded.set(file, expanded)
      if (more.chat !== undefined) device.chats.set(file, more.chat)
      if (more.assistant !== undefined) device.assistants.set(file, more.assistant)
    },
    async readDraft() {
      assertOpened()
      if (device.failDraft) throw new Error('disk I/O error')
      return device.drafts.get(file) ?? null
    },
    async saveDraft(draft) {
      await write((all) => all)
      device.drafts.set(file, draft)
    },
    async deleteDraft() {
      await write((all) => all)
      device.drafts.delete(file)
    },
    async createTaskFromDraft() {
      const entered = device.drafts.get(file)
      if (!entered) throw new Error('Черновика нет.')
      const draft = withTypedChild(entered, '')
      const { day, plannedTime, repeat } = draft
      const rule = repeat && day !== null ? newRule(day, repeat, plannedTime) : null
      const task = {
        ...newTask(draft.title, day, draft),
        ...(rule ? { rule } : {}),
        plan: draft.pomodoroPlan ?? null,
      }
      const children = draft.children.map(({ title, note, labels, pomodoroPlan }, index) => ({
        ...newTask(title, null, { note, labels }, index + 1),
        plan: pomodoroPlan ?? null,
        parentId: task.taskId,
      }))
      await write((all) => [...all, task, ...children])
      device.drafts.delete(file)
      return rule ? currentOccurrence({ task, rule, kept: [] }, today()) : task
    },
    unsentChanges: async () => 0,
    async close() {
      space.closed = true
      watches.clear()
    },
  }
}
