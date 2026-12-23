import type {
  LabelListItem,
  ListContext,
  ListFilter,
  MovedOccurrence,
  ProjectListItem,
  SearchResult,
  TaskOccurrence,
  ViewModule,
} from '@steady/task-sync'
import { noFilter, workingFilter } from '@steady/task-sync/list-filter'
import {
  asListItem,
  filterAfterAdding,
  listAfterAdding,
  listLabel,
  listProject,
} from '@steady/task-sync/task-list'
import { refusalOf } from '@steady/task-sync/task-refusal'
import { homeOf } from '@steady/task-sync/task-search'
import { movedLabel } from '@steady/task-sync/task-schedule'
import { firstView } from '@steady/task-sync/view-state'
import { createContext, use, useEffect, useRef, useState, type ReactNode } from 'react'
import { tasksFor } from '@/modules/task-space'
import { useLabels, type Labels } from '@/modules/labels'
import { useProjects, type Projects } from '@/modules/projects'
import { NoticeBar, useNotice } from '@/shared/ui/notice'
import { useLastList } from '../model/last-list'
import { useStorage, type TaskStorage } from '../model/task-list'
import { useSubtaskTitles } from '../model/subtasks'
import { readTask } from '../model/task-details'
import { forgetNotes, restoreTask, saveWaitingNotes } from '../model/task-note'
import { useToday } from '../model/today'

type AddedTask = {
  id: string
  /** Whether its details open too, as after the full form. */
  details: boolean
}

/** A result of the search whose details are to open, in the module it was looked for from. */
type FoundTask = { id: string; module: ViewModule }

/** The open space of the guest or an account. */
export type Space = {
  owner: string
  /** Why a list may be empty; null until it is known. */
  storage: TaskStorage | null
  /** The file could not be opened or read, so nothing can be written either. */
  unreadable: boolean
  /** Counts the openings of the file; the watches start anew with each. */
  opening: number
  /** Opens the file and the list the user left it at anew. */
  retry: () => void
  retrying: boolean
  /** The task just added, until its list has brought it into view or opened its details. */
  added: AddedTask | null
  projects: Projects
  /** The project whose list is open; null for a shared list and until it is known. */
  project: ProjectListItem | null
  labels: Labels
  /** The label whose list is open; null for another list and until it is known. */
  label: LabelListItem | null
  /**
   * Shows a task just added, in the list of its project or «Входящие» if the current list has no
   * place for it, without the filters that would hide it, and offers to undo it.
   */
  showAdded: (task: TaskOccurrence, options?: { details: boolean }) => void
  /** Tells that a task was created and offers to undo it. */
  tellAdded: (task: Pick<TaskOccurrence, 'taskId'>) => void
  clearAdded: () => void
  /** Until its details are open. */
  found: FoundTask | null
  /**
   * Shows a result of the search with its details open: in the tasks over the list that has it, in
   * another module over that one.
   */
  showFound: (result: SearchResult) => void
  clearFound: () => void
  /**
   * Shows an occurrence with its details open, by its id, in the tasks: over the list on screen if it is
   * there, else over the one that has it.
   */
  showOccurrence: (id: string) => Promise<void>
  /** Tells that the user moved a task to «Удалённые» and offers to bring it back. */
  tellDeleted: (task: Pick<TaskOccurrence, 'taskId' | 'parent'>) => void
  /**
   * Tells that the user moved an occurrence to another day and offers to move it back;
   * `onGoOn` hears what to show instead if the rule gives it no more there.
   */
  tellMoved: (moved: MovedOccurrence, onGoOn: (next: TaskOccurrence) => void) => void
  /** Gives up what is typed for a task that is gone for good, by its `taskId`. */
  forget: (taskId: string) => void
  /** What the user types for new subtasks of the saved tasks. */
  subtaskTitles: ReturnType<typeof useSubtaskTitles>
  /** What the last command did, with «Отменить». */
  notice: ReturnType<typeof useNotice>
}

/** Whose tasks the screen shows and where the user is in them. */
type Tasks = {
  /** The current local day, which the lists are watched for. */
  today: string
  /** The open module, which the user returns to; the lists stay as they were left meanwhile. */
  module: ViewModule
  showModule: (module: ViewModule) => void
  list: ListContext
  /** What narrows the list, as the user chose it; see `workingFilter` for what of it works. */
  filter: ListFilter
  /** Opens a list, from another module too. */
  showList: (list: ListContext) => void
  narrow: (filter: ListFilter) => void
  /** The tasks whose subtasks show under them; see `childrenShown`. */
  expanded: readonly string[]
  expand: (task: string, shown: boolean) => void
  /** Null while the account cannot be read, so there are no tasks to show. */
  space: Space | null
}

const TasksContext = createContext<Tasks | null | undefined>(undefined)

/** The tasks on screen; null until the owner and the list they were left at are known. */
export function useRestoredTasks() {
  const tasks = use(TasksContext)
  if (tasks === undefined) throw new Error('Tasks are read outside TasksProvider')
  return tasks
}

/** The tasks on screen, for what shows only once their list is known. */
export function useTasks() {
  const tasks = useRestoredTasks()
  if (tasks === null) throw new Error('Tasks are shown before their list is restored')
  return tasks
}

/** What of the filter works in the list on screen, see `workingFilter`. */
export function useWorkingFilter(): ListFilter {
  const { list, filter, space } = useTasks()
  const labels = space?.labels.all
  // Until the labels are read none of the chosen ones is taken for a deleted one.
  return labels ? workingFilter(filter, list, labels, space.project) : filter
}

/**
 * The tasks of `owner` on a screen: the current day and the list, first the one the user left
 * this owner at. Another owner starts the screen anew; nothing of the previous one stays.
 */
export function TasksProvider({
  owner,
  checking,
  children,
}: {
  /** The guest or the account; null while it is not known. */
  owner: string | null
  /** Whether the owner is still being found out. */
  checking: boolean
  children: ReactNode
}) {
  if (owner !== null)
    return (
      <OpenTasks key={owner} owner={owner}>
        {children}
      </OpenTasks>
    )
  if (checking) return <TasksContext value={null}>{children}</TasksContext>
  return <NoSpace>{children}</NoSpace>
}

/** The lists while the account cannot be read: nothing is in them and no list is kept. */
function NoSpace({ children }: { children: ReactNode }) {
  const today = useToday()
  const [module, showModule] = useState<ViewModule>(firstView.module)
  const [list, setList] = useState<ListContext>(firstView.list)
  return (
    <TasksContext
      value={{
        today,
        module,
        showModule,
        list,
        filter: noFilter,
        showList(next) {
          setList(next)
          showModule('tasks')
        },
        narrow() {},
        expanded: [],
        expand() {},
        space: null,
      }}
    >
      {children}
    </TasksContext>
  )
}

function OpenTasks({ owner, children }: { owner: string; children: ReactNode }) {
  const today = useToday()
  const { place, restore, show, showModule, narrow, expand } = useLastList(owner)
  const list = place?.list ?? null
  const { storage, unreadable, opening, reopen } = useStorage(owner)
  const [added, setAdded] = useState<AddedTask | null>(null)
  const [found, setFound] = useState<FoundTask | null>(null)
  const notice = useNotice()
  const subtaskTitles = useSubtaskTitles(owner)
  const projects = useProjects(owner, opening, () => saveWaitingNotes(owner))
  const project = projects.find(listProject(list))
  const labels = useLabels(owner, opening, (deleted) =>
    notice.show({
      label: 'Метка удалена',
      failure: 'Не удалось вернуть метку.',
      undo: async () => tasksFor(owner).undoDeleteLabel(deleted),
    }),
  )
  const label = labels.find(listLabel(list))
  /** The project of the list is none of this space, as one whose creation the server refused. */
  const unknownProject =
    listProject(list) !== null &&
    projects.all !== null &&
    project === null &&
    storage?.firstLoad === 'loaded'
  /** The label of the list was deleted, here or on another device. */
  const unknownLabel =
    listLabel(list) !== null &&
    labels.all !== null &&
    label === null &&
    storage?.firstLoad === 'loaded'
  useEffect(() => {
    if (unknownProject) show(firstView.list)
    if (unknownLabel) show('all')
  })
  // A task may be written after its sheet was closed and another list opened.
  const current = useRef(place)
  useEffect(() => {
    current.current = place
  }, [place])
  if (place === null || list === null) return <TasksContext value={null}>{children}</TasksContext>
  /** Opens the details of a result in `module`, in the tasks over the list that has it. */
  const showFound = ({ item, opens }: SearchResult, module?: ViewModule) => {
    const shown = current.current ?? place
    const target = module ?? shown.module
    if (target === 'tasks')
      show(opens ?? shown.list, {
        module: target,
        ...(opens === null ? { filter: shown.filter } : {}),
        // The row of a subtask is there once its task shows it.
        ...(item.parent ? { parent: item.parent.taskId } : {}),
      })
    setFound({ id: item.id, module: target })
  }
  /** Gives up what is typed for a task that is gone for good. */
  function forget(taskId: string) {
    subtaskTitles.drop([taskId])
    forgetNotes(owner, taskId)
  }
  const tellAdded = ({ taskId }: Pick<TaskOccurrence, 'taskId'>) =>
    notice.show({
      label: 'Задача создана',
      failure: 'Не удалось отменить добавление.',
      // A task with a session stays until the session is over.
      refusal: refusalOf,
      undo: async () => {
        await tasksFor(owner).undoCreation(taskId)
        forget(taskId)
      },
    })
  const space: Space = {
    forget,
    owner,
    storage,
    unreadable,
    opening,
    retry: () => reopen.mutate(restore),
    retrying: reopen.isPending,
    added,
    projects,
    project,
    labels,
    label,
    showAdded(task, { details } = { details: false }) {
      const shown = current.current ?? place
      const subject = {
        project: projects.find(listProject(shown.list)),
        labels: labels.all ?? [],
      }
      const next = listAfterAdding(shown.list, today, task, shown.filter, subject)
      const filter = filterAfterAdding(shown.list, today, task, shown.filter, subject)
      if (next !== shown.list || filter !== shown.filter) show(next, { filter })
      // Its details would cover another module, opened while the task was being written.
      setAdded({ id: task.id, details: details && shown.module === 'tasks' })
      tellAdded(task)
    },
    tellAdded,
    clearAdded: () => setAdded(null),
    found,
    showFound: (result) => showFound(result),
    clearFound: () => setFound(null),
    async showOccurrence(id) {
      const read = await readTask(owner, id)
      if (read === null)
        return notice.show({ label: 'Не удалось открыть задачу сессии.', undo: null })
      const item = asListItem('all', today, read)
      const { list, filter } = current.current ?? place
      const here = await tasksFor(owner).searchTasks({
        query: item.title,
        list,
        filter,
        today,
        everywhere: false,
      })
      const isHere = here.results.some((result) => result.item.id === id)
      showFound({ item, opens: isHere ? null : homeOf(item) }, 'tasks')
    },
    tellDeleted: ({ taskId, parent }) =>
      notice.show({
        label: `${parent ? 'Подзадача' : 'Задача'} перемещена в «Удалённые»`,
        failure: `Не удалось восстановить ${parent ? 'подзадачу' : 'задачу'}.`,
        undo: () => restoreTask(owner, taskId),
      }),
    tellMoved: (moved, onGoOn) =>
      notice.show({
        label: movedLabel(moved),
        failure: moved.to === null ? 'Не удалось вернуть день.' : 'Не удалось отменить перенос.',
        refusal: refusalOf,
        undo: async () => {
          const next = await tasksFor(owner).undoMove(moved)
          if (next) onGoOn(next)
        },
      }),
    subtaskTitles,
    notice,
  }
  return (
    <TasksContext
      value={{
        today,
        module: place.module,
        showModule,
        list,
        filter: place.filter,
        showList: (next) => show(next, { module: 'tasks' }),
        narrow,
        expanded: place.expanded,
        expand,
        space,
      }}
    >
      {children}
    </TasksContext>
  )
}

/** What the last command did, at the bottom of the screen until its details show it. */
export function TaskNotice() {
  const space = useRestoredTasks()?.space
  return space && <NoticeBar notice={space.notice} />
}
