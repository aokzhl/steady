import { createContext, use, useCallback, useEffect, useState, type ReactNode } from 'react'
import { takesTasks } from '@steady/task-sync/project'
import { noFilter, openedFilter, workingFilter } from '@steady/task-sync/list-filter'
import { firstView } from '@steady/task-sync/view-state'
import { withExpanded } from '@steady/task-sync/subtask'
import {
  asListItem,
  filterAfterAdding,
  inList,
  listAfterAdding,
  listKey,
  listLabel,
  listProject,
} from '@steady/task-sync/task-list'
import { useLabels, type Labels } from '@/modules/labels'
import { useProjects, type Projects } from '@/modules/projects'
import type {
  LabelListItem,
  ListContext,
  ListFilter,
  ProjectListItem,
  SearchResult,
  TaskListItem,
  TaskOccurrence,
  ViewState,
} from '@/shared/api'
import { useNewTask } from '../model/new-task'
import { useNotes } from '../model/notes'
import { useNotice } from '../model/notice'
import { useSubtasks } from '../model/subtasks'
import { useSelectedTask, type TaskFields } from '../model/selected-task'
import { useSelection } from '../model/selection'
import { useTaskCommands, type TaskCommand } from '../model/task-commands'
import { useTaskSpace } from '../model/task-space'
import { useTitleEdit } from '../model/title-edit'
import { useToday } from '../model/today'
import { useViewState } from '../model/view-state'

/** Where the user is in the tasks: the list, the selected task and the sidebar. */
type Navigation = {
  /** The current local day, which the lists are watched for. */
  today: string
  list: ListContext
  /** What narrows the list, as far as it works there. */
  filter: ListFilter
  /** Opens `list`. */
  showList: (list: ListContext) => void
  /** Counts the choices of a list; each one leaves the details for the list. */
  visit: number
  sidebarHidden: boolean
  toggleSidebar: () => void
  /** The tasks whose subtasks show under them, by the ids of the tasks. */
  expanded: readonly string[]
  expand: (task: string, shown: boolean) => void
}

type OpenSpace = ReturnType<typeof useTaskSpace> & {
  projects: Projects
  /** The project whose list is open; null for a shared list, or until it is known. */
  project: ProjectListItem | null
  labels: Labels
  /** Narrows the open list. */
  narrow: (filter: ListFilter) => void
  /** Deletes a label and tells it with «Отменить»; true once it is gone. */
  removeLabel: (label: LabelListItem) => Promise<boolean>
  /**
   * The selected task: the last selected one while the list shows it. Without it the first task
   * takes its place and is selected from then on. A task the user still works with stays selected
   * also while the list does not show it, and one they removed leaves none; see `useSelection`.
   */
  selected: TaskListItem | null
  /**
   * Selects a task, or a subtask, which then shows under its task; with `keep` it stays selected also
   * once the list no longer shows it.
   */
  select: (item: TaskListItem, keep?: boolean) => void
  scope: string
  /** Opens a task or a subtask the search found, in the list it leads to. */
  openFound: (result: SearchResult) => void
  /** The occurrence whose details open once it is selected; null without one. */
  found: string | null
  foundOpened: () => void
  /** Moves the focus to the list, once it is there; `listFocus` counts the requests. */
  focusList: () => void
  listFocus: number
  /** The fields of the selected task for its details; null without one. */
  fields: TaskFields | null
  newTask: ReturnType<typeof useNewTask>
  /** What the last command did, with its undo. */
  notice: ReturnType<typeof useNotice>
  /**
   * Tells that a task was created and selects it, in «Входящие» if the list does not show it:
   * `added` with the quick add line, `created` with the form.
   */
  added: (task: TaskOccurrence) => void
  created: (task: TaskOccurrence) => void
  /** Moves a task to «Удалённые» and tells it with «Отменить»; its details close with it. */
  remove: TaskCommand
  /** Removes a task whose creation Focus refused from this Mac; its details close with it. */
  discard: TaskCommand
  /** Brings a deleted task back; its details stay open with it. */
  restore: TaskCommand
  /**
   * Skips a week from its row; a list that shows it no more tells it with «Отменить», and its details
   * stay open.
   */
  skipFromRow: (item: TaskListItem) => Promise<void>
  leavesSkipped: (item: TaskListItem) => boolean
  /** Runs what leaves the selected task once an edit of its title is saved, else stays at it. */
  afterTitle: (action: () => void) => void
  /**
   * Reads the tasks and the place anew after they could not be read; with `keepList`, as for a
   * title typed for the day of the list, the list stays.
   */
  retry: (keepList: boolean) => void
}

type Tasks = Navigation & { space: OpenSpace | null }

const TasksContext = createContext<Tasks | null | undefined>(undefined)

/** The tasks of the window; null until the place the user left them at is known. */
export function useRestoredTasks() {
  const tasks = use(TasksContext)
  if (tasks === undefined) throw new Error('Tasks are read outside TasksProvider')
  return tasks
}

/**
 * Where the search of the window begins and how a result opens; null without a space to search. For
 * the page, which gives it to the search.
 */
export function useSearchPlace() {
  const tasks = useRestoredTasks()
  if (!tasks?.space) return null
  const { list, filter, today, space } = tasks
  return {
    scope: space.scope,
    list,
    filter,
    today,
    storageEmpty: space.empty,
    open: space.openFound,
    focusList: space.focusList,
  }
}

/** The tasks of the window, for what shows only at a known place. */
export function useTasks() {
  const tasks = useRestoredTasks()
  if (tasks === null) throw new Error('Tasks are shown before their place is restored')
  return tasks
}

type TasksProviderProps = {
  /** The scope of the account context; null without tasks to show. */
  scope: string | null
  /** Whether the account context is still being read, so its scope is not known yet. */
  checking: boolean
  children: ReactNode
}

/**
 * Opens the task space of the account context for the window: the guest's or the account's,
 * which main chooses by `scope`, at the place the user left it. A new scope opens its own tasks
 * and place anew; nothing of the previous one stays.
 */
export function TasksProvider({ scope, checking, children }: TasksProviderProps) {
  if (scope)
    return (
      <OpenTasks key={scope} scope={scope}>
        {children}
      </OpenTasks>
    )
  if (checking) return <TasksContext value={null}>{children}</TasksContext>
  return <NoSpace>{children}</NoSpace>
}

function useNavigation(
  view: ViewState,
  move: (change: Partial<ViewState>) => void,
): Omit<Navigation, 'showList'> & { showList: (list: ListContext, occurrence?: string) => void } {
  const today = useToday()
  const [visit, setVisit] = useState(0)
  return {
    today,
    list: view.list,
    filter: view.filter,
    showList(list, occurrence) {
      setVisit((visits) => visits + 1)
      // The same list keeps its items.
      const next = listKey(list) === listKey(view.list) ? view.list : list
      const filter = openedFilter(next, view.filter)
      move({ list: next, filter, ...(occurrence === undefined ? {} : { occurrence }) })
    },
    visit,
    sidebarHidden: view.sidebarHidden,
    toggleSidebar: () => move({ sidebarHidden: !view.sidebarHidden }),
    expanded: view.expanded,
    expand: (task, shown) => move({ expanded: withExpanded(view.expanded, task, shown) }),
  }
}

/** The window without a space, as when the account cannot be read: a place it does not keep. */
function NoSpace({ children }: { children: ReactNode }) {
  const [view, setView] = useState<ViewState>(firstView)
  const navigation = useNavigation(view, (change) => setView({ ...view, ...change }))
  return <TasksContext value={{ ...navigation, space: null }}>{children}</TasksContext>
}

function OpenTasks({ scope, children }: { scope: string; children: ReactNode }) {
  const { view, known, restore: restoreView, move } = useViewState(scope)
  const navigation = useNavigation(view ?? firstView, move)
  const { list, today } = navigation
  const kept = navigation.filter
  const space = useTaskSpace(scope, view && list, kept, today)
  const projects = useProjects(scope, space.opening)
  const labels = useLabels(scope, space.opening)
  const project = projects.find(listProject(list))
  // A kept place may name a project this file does not have: Today opens instead.
  const missing = listProject(list) !== null && projects.all !== null && project === null
  useEffect(() => {
    if (missing) move({ list: firstView.list, filter: noFilter })
  }, [missing, move])
  // The label of the list was deleted, here or on another device.
  const unlabelled =
    listLabel(list) !== null && labels.all !== null && !labels.find(listLabel(list))
  useEffect(() => {
    if (unlabelled) move({ list: 'all', filter: noFilter })
  }, [unlabelled, move])
  const subject = { project, labels: labels.all ?? [] }
  const filter = labels.all ? workingFilter(kept, list, labels.all, project) : kept
  // The form opened over a project that takes no tasks cannot give it one.
  const newTask = useNewTask(scope, project && !takesTasks(project) ? 'inbox' : list, today)
  const { editing, setTitleEdit, afterTitle } = useTitleEdit()
  const notes = useNotes(scope)
  const subtasks = useSubtasks(scope)
  const notice = useNotice()
  const selection = useSelection(view?.occurrence ?? null, space.items, editing, space.narrowing)
  const selectedId = selection.selected?.id ?? null
  const [found, setFound] = useState<string | null>(null)
  const foundOpened = useCallback(() => setFound(null), [])
  const [listFocus, setListFocus] = useState(0)
  const focusList = useCallback(() => setListFocus((request) => request + 1), [])
  const { tellCreated, tellMoved, tellSkipped, ...commands } = useTaskCommands({
    scope,
    selection,
    notes,
    subtasks,
    notice,
    onUndone(moved, next) {
      if (selectedId === moved) goOnWith(next)
    },
  })
  /** Whether the open list shows the week no more once it is skipped, as the ones of all days. */
  const leavesSkipped = (item: TaskListItem) =>
    !inList(list, today, { ...item, skipped: true }, filter)
  /** The details go on with `next`: the lists do not show the occurrence of before any more. */
  function goOnWith(next: TaskOccurrence) {
    selection.create(asListItem(list, today, next))
    move({ occurrence: next.id })
    setFound(next.id)
  }
  const { selected, fields } = useSelectedTask({
    scope,
    list,
    today,
    space,
    selection,
    notes,
    subtasks,
    onTitleEdit: setTitleEdit,
    onReplaced: goOnWith,
    onMoved: tellMoved,
  })
  // The first task shown in place of one the list does not have is selected: neither a task that
  // comes before it now nor the return of the previous one changes the open details. A place that
  // was not read keeps what it holds until the user chooses.
  const replaced =
    known && !space.narrowing && selectedId !== null && selectedId !== view?.occurrence
  useEffect(() => {
    if (replaced) move({ occurrence: selectedId })
  }, [replaced, selectedId, move])
  if (!view) return <TasksContext value={null}>{children}</TasksContext>

  function showCreated(task: TaskOccurrence) {
    const next = listAfterAdding(list, today, task, filter, subject)
    selection.create(asListItem(next, today, task))
    move({
      list: next,
      filter: filterAfterAdding(list, today, task, filter, subject),
      occurrence: task.id,
    })
  }
  return (
    <TasksContext
      value={{
        ...navigation,
        filter,
        showList: (list) =>
          afterTitle(() => {
            selection.choose(null)
            navigation.showList(list)
          }),
        space: {
          ...space,
          scope,
          found,
          foundOpened,
          focusList,
          listFocus,
          openFound: ({ item, opens }) =>
            afterTitle(() => {
              newTask.close()
              selection.choose(item)
              if (item.parent && item.deletedAt === null)
                navigation.expand(item.parent.taskId, true)
              if (opens) navigation.showList(opens, item.id)
              else move({ occurrence: item.id })
              setFound(item.id)
            }),
          projects,
          project,
          labels,
          narrow: (next) =>
            afterTitle(() => {
              selection.choose(null)
              move({ filter: next })
            }),
          async removeLabel({ id }) {
            const undo = await labels.remove(id)
            if (undo)
              notice.show({
                label: 'Метка удалена',
                failure: 'Не удалось вернуть метку.',
                undo,
                near: 'sidebar',
              })
            return undo !== null
          },
          selected,
          select(item, keep) {
            selection.choose(item, keep)
            // Only what changes is saved: the kept place may not have been read.
            const occurrence = item.id
            const parent = item.parent?.taskId
            const expanded =
              parent === undefined ? view.expanded : withExpanded(view.expanded, parent, true)
            const change = {
              ...(occurrence === view.occurrence ? {} : { occurrence }),
              ...(expanded === view.expanded ? {} : { expanded }),
            }
            if (Object.keys(change).length > 0) move(change)
          },
          fields,
          newTask,
          notice,
          added(task) {
            tellCreated(task)
            // An edit the user has not finished keeps its task, unless the list has to change.
            if (
              !editing ||
              listKey(listAfterAdding(list, today, task, filter, subject)) !== listKey(list)
            )
              afterTitle(() => showCreated(task))
          },
          created(task) {
            tellCreated(task)
            showCreated(task)
          },
          ...commands,
          /** Skips a week from its row, which may leave the list with the menu that had the focus. */
          async skipFromRow(item) {
            // The next week takes its row: the details do not jump to another task.
            if (selectedId === item.id) selection.hold(item.id)
            if ((await space.setSkipped(item.id, true)) && leavesSkipped(item)) tellSkipped(item.id)
          },
          leavesSkipped,
          afterTitle,
          retry(keepList) {
            if (keepList) move({ list: view.list })
            space.reopen.mutate(restoreView)
          },
        },
      }}
    >
      {children}
    </TasksContext>
  )
}
