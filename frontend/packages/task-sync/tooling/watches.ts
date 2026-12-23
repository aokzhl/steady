import type {
  ListContext,
  ListFilter,
  TaskDetails,
  TaskListCounts,
  TaskListItem,
  TaskSpace,
} from '../index.ts'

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

/** The titles of a list as an outline: «Макет», then «Макет › Черновик» for each subtask shown. */
export const outline = (items: readonly TaskListItem[]) =>
  items.flatMap((item) => [
    (item.parent ? item.parent.title + ' › ' : '') + item.title,
    ...item.children.map((child) => item.title + ' › ' + child.title),
  ])
