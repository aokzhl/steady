import type {
  ListContext,
  ListFilter,
  Repeat,
  PeriodTasks,
  TaskDetails,
  TaskDraft,
  TaskListCounts,
  TaskListItem,
  TaskSpace,
} from '../index.ts'
import { newDraft } from '../model/task-draft.ts'

// What the watches of a space show, once, for the tests.

type Watch<T> = (listener: (value: T) => void, onError: (error: Error) => void) => () => void

/** The first value of a watch that satisfies `expected`; the first one by default. */
export function when<T>(watch: Watch<T>, expected: (value: T) => boolean = () => true) {
  return new Promise<T>((resolve, reject) => {
    const stop = watch((value) => {
      if (!expected(value)) return
      stop()
      resolve(value)
    }, reject)
  })
}

export const itemsOf = (tasks: TaskSpace, today: string, list: ListContext, filter?: ListFilter) =>
  when<TaskListItem[]>((...on) => tasks.watchList(list, today, ...on, filter))

export const countsOf = (tasks: TaskSpace, today: string) =>
  when<TaskListCounts>((...on) => tasks.watchCounts(today, ...on))

export const detailsOf = (tasks: TaskSpace, occurrence: string) =>
  when<TaskDetails | null>((...on) => tasks.watchTask(occurrence, ...on))

/** A clock that never gives one moment twice, as tasks added by hand: their order is by it. */
export function ticking(from = '2026-12-23T09:00:00.000Z') {
  let moment = Date.parse(from)
  return { now: () => new Date((moment += 100)) }
}

/** The titles of a list as an outline: «Макет», then «Макет › Черновик» for each subtask shown. */
export const outline = (items: readonly TaskListItem[]) =>
  items.flatMap((item) => [
    (item.parent ? item.parent.title + ' › ' : '') + item.title,
    ...item.children.map((child) => item.title + ' › ' + child.title),
  ])

export const periodOf = async (tasks: TaskSpace, from: string, through: string) =>
  (await calendarOf(tasks, from, through, from)).planned

export const calendarOf = (tasks: TaskSpace, from: string, through: string, today: string) =>
  when<PeriodTasks>((...on) => tasks.watchPeriod({ from, through }, today, ...on))

/** Creates a repeating task through the draft, as the form does. */
export async function addSeries(
  tasks: TaskSpace,
  title: string,
  { day, repeat, ...draft }: { day: string; repeat: Repeat } & Partial<TaskDraft>,
) {
  await tasks.saveDraft({ ...newDraft('inbox', day), title, day, repeat, ...draft })
  return tasks.createTaskFromDraft()
}

/** The days of items with a mark at the done ones: «2026-12-24 ✓». */
export const daysOf = (items: readonly TaskListItem[]) =>
  items.map((item) => item.scheduledOn + (item.completed ? ' ✓' : ''))
