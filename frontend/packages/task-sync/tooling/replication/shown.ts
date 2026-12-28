// What the devices of the check show, once it is what a section waits for.
import type {
  TaskSpace,
  TaskDetails,
  ActiveSession,
  LabelListItem,
  ListContext,
  Profile,
  ProjectListItem,
  TaskListItem,
  TaskOccurrence,
  ResultsQueue,
  TimeReport,
  TimeResult,
} from '../../index.ts'
import { noFilter, type ListFilter } from '../../model/list-filter.ts'
import { listKey } from '../../model/task-lists.ts'
import { shownItems, shownLabels, shownProjects } from '../watches.ts'
import type { Today } from './devices.ts'
import { day, focusSql } from './stand.ts'

export const confirmed = (list: TaskOccurrence[]) =>
  list.every((task) => task.delivery.state === 'confirmed')

export const inConflict = (task: TaskOccurrence) => task.delivery.state === 'conflict'

/** Whether every task but the `contested`, by their ids, is confirmed. */
export const confirmedBut = (contested: string[]) => (list: TaskOccurrence[]) =>
  confirmed(list.filter((task) => !contested.includes(task.id)))

/** How PowerSync 1.29 gives a timestamptz to clients: ISO 8601 in UTC with microseconds. */
export const powerSyncMoment = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/

export async function waitFor<T>(found: () => Promise<T | undefined | false>): Promise<T> {
  for (let i = 0; i < 300; i++) {
    const value = await found()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error('Timed out')
}

/** The profile of the space once it satisfies `expected`. */
export async function profileOf(tasks: TaskSpace, expected: (profile: Profile) => boolean) {
  let last: Profile | undefined
  let failure: Error | undefined
  const stop = tasks.watchProfile(
    (profile) => (last = profile),
    (error) => (failure = error),
  )
  try {
    return await waitFor(async () => {
      if (failure) throw failure
      return last && expected(last) && last
    })
  } catch (error) {
    throw new Error('No such profile, last: ' + JSON.stringify(last), { cause: error })
  } finally {
    stop()
  }
}

/** The items of `list` under `filter` for the day of the check once they satisfy `expected`. */
export function listed(
  tasks: TaskSpace,
  list: ListContext,
  expected: (items: TaskListItem[]) => boolean,
  filter: ListFilter = noFilter,
) {
  return new Promise<TaskListItem[]>((resolve, reject) => {
    let last: TaskListItem[] | null = null
    const end = (settle: () => void) => {
      clearTimeout(timer)
      stop()
      settle()
    }
    const timer = setTimeout(
      () =>
        end(() => reject(new Error(`Timed out, last ${listKey(list)}: ` + JSON.stringify(last)))),
      30_000,
    )
    const watch = shownItems(tasks, day, list, filter)
    const stop = watch(
      (items) => {
        last = items
        if (expected(items)) end(() => resolve(items))
      },
      (error) => end(() => reject(error)),
    )
  })
}

/** The projects of an account, archived ones too, once they satisfy `expected`. */
export function projectsOf(tasks: TaskSpace, expected: (projects: ProjectListItem[]) => boolean) {
  return new Promise<ProjectListItem[]>((resolve, reject) => {
    let last: ProjectListItem[] | null = null
    const end = (settle: () => void) => {
      clearTimeout(timer)
      stop()
      settle()
    }
    const timer = setTimeout(
      () => end(() => reject(new Error('Timed out, last projects: ' + JSON.stringify(last)))),
      30_000,
    )
    const stop = shownProjects(tasks, day)(
      (projects) => {
        last = projects
        if (expected(projects)) end(() => resolve(projects))
      },
      (error) => end(() => reject(error)),
    )
  })
}

/** The labels of an account once they satisfy `expected`. */
export function labelsOf(tasks: TaskSpace, expected: (labels: LabelListItem[]) => boolean) {
  return new Promise<LabelListItem[]>((resolve, reject) => {
    let last: LabelListItem[] | null = null
    const end = (settle: () => void) => {
      clearTimeout(timer)
      stop()
      settle()
    }
    const timer = setTimeout(
      () => end(() => reject(new Error('Timed out, last labels: ' + JSON.stringify(last)))),
      30_000,
    )
    const stop = shownLabels(tasks)(
      (labels) => {
        last = labels
        if (expected(labels)) end(() => resolve(labels))
      },
      (error) => end(() => reject(error)),
    )
  })
}

/** The occurrence `id` in the open Today once Focus has confirmed it and it satisfies `expected`. */
export async function shownTask(
  tasks: Today,
  id: string,
  expected: (task: TaskOccurrence) => boolean,
) {
  const is = (task: TaskOccurrence) =>
    task.id === id && task.delivery.state === 'confirmed' && expected(task)
  return (await tasks.until((list) => list.some(is))).find(is)!
}

/** The results of the time tools of a task once they satisfy `expected`. */
export function resultsOf(
  tasks: TaskSpace,
  task: string,
  expected: (results: TimeResult[]) => boolean = () => true,
) {
  return new Promise<TimeResult[]>((resolve, reject) => {
    let last: TimeResult[] | null = null
    const timer = setTimeout(
      () => reject(new Error('Timed out, last results: ' + JSON.stringify(last))),
      30_000,
    )
    const stop = tasks.watchTimeResults(
      { task },
      (results) => {
        last = results
        if (!expected(results)) return
        clearTimeout(timer)
        stop()
        resolve(results)
      },
      reject,
    )
  })
}
/** Without how far each got on its way: a device that made one waits for the answer, the other has it. */
export const counted = (results: TimeResult[]) =>
  results.map(({ delivery: _delivery, ...result }) => result)
export const sessionOf = (tasks: TaskSpace) =>
  new Promise<ActiveSession | null>((resolve, reject) => {
    const stop = tasks.watchSession((session) => {
      stop()
      resolve(session)
    }, reject)
  })
export const resultsQueue = (tasks: TaskSpace) =>
  new Promise<ResultsQueue>((resolve, reject) => {
    const stop = tasks.watchResultsQueue((queue) => {
      setTimeout(() => stop())
      resolve(queue)
    }, reject)
  })
/** «Отчёт» of this month. */
export const monthReport = (tasks: TaskSpace) =>
  new Promise<TimeReport>((resolve, reject) => {
    const today = new Date().toISOString().slice(0, 10)
    const stop = tasks.watchReport(
      { period: 'month', day: today, tool: null },
      (report) => {
        setTimeout(() => stop())
        resolve(report)
      },
      reject,
    )
  })
/** Works on an occurrence with the stopwatch for a second or a little more. */
export async function work(tasks: TaskSpace, occurrence: string): Promise<string> {
  await tasks.startSession({ tool: 'stopwatch', occurrence })
  return waitFor(async () => {
    const session = await sessionOf(tasks)
    return session !== null && session.activeMs >= 1000 && session.id
  })
}
export const labelNames = (task: TaskOccurrence) =>
  (task.labels ?? []).map(({ name }) => name).join()

export async function delivered(tasks: TaskSpace) {
  for (let i = 0; (await tasks.unsentChanges()) > 0; i++) {
    // The machines of CI take over ten seconds for a request of a hundred changes.
    if (i > 1800) throw new Error('The queue was not delivered to Focus')
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

/** The details of an occurrence once they satisfy `expected`. */
export const details = (
  tasks: TaskSpace,
  expected: (shown: TaskDetails) => boolean,
  occurrence: string,
) =>
  new Promise<TaskDetails>((resolve, reject) => {
    let last: TaskDetails | null = null
    const timer = setTimeout(
      () => reject(new Error('Timed out, last details: ' + JSON.stringify(last))),
      30_000,
    )
    const stop = tasks.watchTask(
      occurrence,
      (shown) => {
        last = shown
        if (!shown || !expected(shown)) return
        clearTimeout(timer)
        stop()
        resolve(shown)
      },
      reject,
    )
  })

/** How many subtasks a task has in Focus. */
export const subtasksIn = (task: string) =>
  focusSql(`SELECT count(*) FROM tasks WHERE parent_id = '${task}'`)
