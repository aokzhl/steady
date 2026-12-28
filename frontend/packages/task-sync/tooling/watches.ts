import type {
  LabelListItem,
  ListContext,
  ListedRecord,
  ListFilter,
  ProjectListItem,
  Repeat,
  SpaceRequest,
  SpaceSnapshot,
  TaskDetails,
  TaskDraft,
  TaskListCounts,
  TaskListItem,
  TaskOccurrence,
  TaskSpace,
} from '../index.ts'
import type { PeriodTasks } from '../model/calendar.ts'
import { noFilter } from '../model/list-filter.ts'
import { newDraft } from '../model/task-draft.ts'

// What a space shows, for the tests: the parts of its snapshot live (`shown…`) and once (`…Of`).

export type Watch<T> = (
  listener: (value: T) => void,
  onError?: (error: Error) => void,
) => () => void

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

/** The items the places of a snapshot stand for, each with its task, its project and its labels. */
export function itemsFrom(
  snapshot: SpaceSnapshot,
  places: readonly ListedRecord[],
): TaskListItem[] {
  return places.map(({ id, children, ...place }) => {
    const occurrence = snapshot.occurrences.find((record) => record.id === id)!
    const task = snapshot.tasks.find((record) => record.id === occurrence.taskId)!
    const project = snapshot.projects.find((record) => record.id === task.projectId)
    const labels = snapshot.labels.filter((record) => task.labelIds.includes(record.id))
    return {
      ...occurrence,
      ...place,
      title: task.title,
      priority: task.priority,
      project: project
        ? {
            id: project.id,
            name: project.name,
            color: project.color,
            archived: project.archived,
            createdAt: project.createdAt,
          }
        : null,
      labels: labels.map(({ id: label, name, color, createdAt }) => ({
        id: label,
        name,
        color,
        createdAt,
      })),
      children: itemsFrom(snapshot, children),
    }
  })
}

/** The day of the parts that are the same on every day. */
const anyDay = '2026-01-01'

type Space = Pick<TaskSpace, 'watchSpace'>

/** What `read` takes of the snapshot of `request`, live. */
export const shown =
  <T>(
    tasks: Space,
    request: Pick<SpaceRequest, 'today'> & Partial<SpaceRequest>,
    read: (snapshot: SpaceSnapshot) => T,
  ): Watch<T> =>
  (listener, onError) =>
    tasks.watchSpace(
      { list: null, period: null, occurrence: null, ...request },
      (snapshot) => listener(read(snapshot)),
      onError,
    )

export const shownItems = (
  tasks: Space,
  today: string,
  list: ListContext,
  filter: ListFilter = noFilter,
) =>
  shown(tasks, { today, list: { list, filter } }, (snapshot) => itemsFrom(snapshot, snapshot.list!))

/** The groups of the calendar for the days from `from` to `through`. */
export const shownPeriod = (tasks: Space, from: string, through: string, today: string) =>
  shown(tasks, { today, period: { from, through } }, (snapshot): PeriodTasks => {
    const { planned, undated, week } = snapshot.calendar!
    return {
      planned: itemsFrom(snapshot, planned),
      undated: itemsFrom(snapshot, undated),
      week: itemsFrom(snapshot, week),
    }
  })

/** The tasks planned for `day` by their titles, without their subtasks and what only a list tells. */
export const shownDay =
  (tasks: Space, day: string): Watch<TaskOccurrence[]> =>
  (listener, onError) =>
    shownPeriod(
      tasks,
      day,
      day,
      day,
    )(({ planned }) => {
      const list = planned.map(
        ({ group: _g, progress: _p, contextOnly: _c, keptForChildren: _k, ...task }) => ({
          ...task,
          children: [],
        }),
      )
      listener(list.sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : 0)))
    }, onError)

export const shownCounts = (tasks: Space, today: string) =>
  shown(tasks, { today }, ({ counts }) => counts)

/** Every project, archived ones too, with its open tasks on the day `today`. */
export const shownProjects = (tasks: Space, today: string) =>
  shown(tasks, { today }, ({ projects }) => projects)

export const shownLabels = (tasks: Space) => shown(tasks, { today: anyDay }, ({ labels }) => labels)

export const shownEmpty = (tasks: Space) => shown(tasks, { today: anyDay }, ({ empty }) => empty)

export const itemsOf = (...of: Parameters<typeof shownItems>) =>
  when<TaskListItem[]>(shownItems(...of))

export const countsOf = (...of: Parameters<typeof shownCounts>) =>
  when<TaskListCounts>(shownCounts(...of))

export const projectsOf = (...of: Parameters<typeof shownProjects>) =>
  when<ProjectListItem[]>(shownProjects(...of))

export const labelsOf = (tasks: Space) => when<LabelListItem[]>(shownLabels(tasks))

export const isEmpty = (tasks: Space) => when<boolean>(shownEmpty(tasks))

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

export const calendarOf = (...of: Parameters<typeof shownPeriod>) =>
  when<PeriodTasks>(shownPeriod(...of))

export const periodOf = async (tasks: TaskSpace, from: string, through: string) =>
  (await calendarOf(tasks, from, through, from)).planned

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
