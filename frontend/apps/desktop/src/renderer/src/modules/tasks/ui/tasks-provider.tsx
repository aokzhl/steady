import {
  createContext,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { observer } from 'mobx-react-lite'
import type { Label } from '@steady/stores'
import { takesTasks } from '@steady/task-sync/project'
import { noFilter, openedFilter, workingFilter } from '@steady/task-sync/list-filter'
import { firstView } from '@steady/task-sync/view-state'
import { noReportFilter } from '@steady/task-sync/time-report'
import { isInCalendar } from '@steady/task-sync/calendar'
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
import { moveOf } from '@steady/task-sync/task-schedule'
import { homeOf } from '@steady/task-sync/task-search'
import { useForm, type UseFormReturn } from 'react-hook-form'
import { PomodoroLauncher, useFocusSession, type FocusSession } from '@/modules/focus'
import type { ProjectSession } from '@/modules/projects'
import { SpaceProvider, useSpace } from '@/modules/space'
import type {
  CalendarView,
  ListContext,
  ListFilter,
  PomodoroLaunch,
  ProjectListItem,
  ReportPlace,
  SearchResult,
  SessionTool,
  TaskListItem,
  TaskOccurrence,
  ViewModule,
  ViewState,
} from '@/shared/api'
import { knownLists, type KnownLabels, type KnownProjects } from '../model/known-lists'
import { useNewTask } from '../model/new-task'
import { useNotes } from '../model/notes'
import { useNotice } from '../model/notice'
import { useSubtasks } from '../model/subtasks'
import { useSelectedTask, type TaskFields } from '../model/selected-task'
import { useSelection } from '../model/selection'
import { useTaskCommands, type TaskCommand } from '../model/task-commands'
import { readTask, useTaskSpace } from '../model/task-space'
import { useTitleEdit } from '../model/title-edit'
import { useToday } from '../model/today'
import { useViewState } from '../model/view-state'
import { useStopSession } from './stop-session-dialog'

/** Where the user is: the module, the list, the selected task, the sidebar and the calendar. */
type Navigation = {
  /** The current local day, which the lists are watched for. */
  today: string
  /** What the window shows: the lists or the calendar. */
  module: ViewModule
  showModule: (module: ViewModule) => void
  /** Where the user is in the calendar. */
  calendar: CalendarView
  moveCalendar: (change: Partial<CalendarView>) => void
  /** The tool «Фокус» starts. */
  focusTool: SessionTool
  chooseFocusTool: (tool: SessionTool) => void
  /** Where the user is in «Отчёт». */
  report: ReportPlace
  moveReport: (change: Partial<ReportPlace>) => void
  /** Opens «Хронология» of today. */
  openTimeline: () => void
  /** Opens «Отчёт» with the tasks of a project in this week. */
  openProjectReport: (project: string) => void
  list: ListContext
  /** What narrows the list, as far as it works there. */
  filter: ListFilter
  /** Opens `list` in the module of the tasks. */
  showList: (list: ListContext) => void
  /** Counts the choices of a list and of a module; each one leaves the details for it. */
  visit: number
  sidebarHidden: boolean
  toggleSidebar: () => void
  /** Whether the user closed the details beside the lists. */
  detailsHidden: boolean
  /** The tasks whose subtasks show under them, by the ids of the tasks. */
  expanded: readonly string[]
  expand: (task: string, shown: boolean) => void
}

const pomodoroStarted = 'Помодоро началось'

type OpenSpace = ReturnType<typeof useTaskSpace> & {
  projects: KnownProjects
  /** What the session means for the projects. */
  projectSession: ProjectSession
  /** The project whose list is open; null for a shared list, or until it is known. */
  project: ProjectListItem | null
  labels: KnownLabels
  /** The session of a time tool, whatever is open. */
  focus: FocusSession
  /** Starts a tool for an occurrence, or without a task, and tells it, or why it did not start. */
  startTool: (tool: SessionTool, occurrence: string | null) => Promise<void>
  /** «Настроить помодоро…»: opens the settings to start a pomodoro with; `from` gets the focus back. */
  configurePomodoro: (target: {
    occurrence: string
    title: string
    from: HTMLElement | null
  }) => void
  /** Opens the task of the session where the user is, else in its own list. */
  openSession: () => Promise<void>
  /** Narrows the open list. */
  narrow: (filter: ListFilter) => void
  /** Deletes a label and tells it with «Отменить»; true once it is gone. */
  removeLabel: (label: Label) => Promise<boolean>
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
  /**
   * Opens or closes the details beside the lists, which stay so also in another list and after a restart.
   * The other modules open theirs for one task at a time.
   */
  showDetails: (shown: boolean) => void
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
  /**
   * Opens the form «Новая задача», for `day` if one is given: a draft goes to it. Without it a new form has
   * the day of the open list or of the calendar.
   */
  openForm: (day?: string) => void
  /** Whether the form was opened or used where the user is now: a narrow window shows it only then. */
  formHere: boolean
  /** The title typed in the quick add line, which outlives the lists without one and the calendar. */
  quickAdd: UseFormReturn<{ title: string }>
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
  /** Whether what is open shows the week no more once it is skipped. */
  leavesSkipped: (item: TaskListItem) => boolean
  /**
   * Moves an occurrence as it shows now to `day`, null for none, and tells it with «Отменить»; the rest of
   * its schedule and its mark stay. A move that is not saved is in `notSaved.schedule`.
   */
  moveTask: (item: TaskListItem, day: string | null) => Promise<void>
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
  const { list, filter, today, module, space } = tasks
  return {
    scope: space.scope,
    list,
    filter,
    today,
    everywhere: module !== 'tasks',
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
      <SpaceProvider key={scope} scope={scope}>
        <OpenTasks scope={scope}>{children}</OpenTasks>
      </SpaceProvider>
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
    module: view.module,
    showModule(module) {
      setVisit((visits) => visits + 1)
      move({ module })
    },
    calendar: view.calendar,
    moveCalendar: (change) => move({ calendar: { ...view.calendar, ...change } }),
    focusTool: view.focusTool,
    chooseFocusTool: (focusTool) => move({ focusTool }),
    report: view.report,
    moveReport: (change) => move({ report: { ...view.report, ...change } }),
    openTimeline() {
      setVisit((visits) => visits + 1)
      const today = { period: 'day', day: null, view: 'timeline' } as const
      move({ module: 'report', report: { ...view.report, ...noReportFilter, ...today } })
    },
    openProjectReport(project) {
      setVisit((visits) => visits + 1)
      const week = { period: 'week', day: null, view: 'summary', group: 'tasks' } as const
      move({ module: 'report', report: { ...noReportFilter, ...week, project } })
    },
    list: view.list,
    filter: view.filter,
    showList(list, occurrence) {
      setVisit((visits) => visits + 1)
      // The same list keeps its items.
      const next = listKey(list) === listKey(view.list) ? view.list : list
      const filter = openedFilter(next, view.filter)
      move({
        module: 'tasks',
        list: next,
        filter,
        ...(occurrence === undefined ? {} : { occurrence }),
      })
    },
    visit,
    sidebarHidden: view.sidebarHidden,
    toggleSidebar: () => move({ sidebarHidden: !view.sidebarHidden }),
    detailsHidden: view.detailsHidden,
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

type OpenTasksProps = { scope: string; children: ReactNode }

const OpenTasks = observer(function OpenTasks({ scope, children }: OpenTasksProps) {
  const { view, known, restore: restoreView, move } = useViewState(scope)
  const navigation = useNavigation(view ?? firstView, move)
  const { list, today, calendar, visit } = navigation
  const inCalendar = navigation.module === 'calendar'
  /** Whether a module without the open list is open: details open there beside it. */
  const aside = navigation.module !== 'tasks'
  const kept = navigation.filter
  const space = useTaskSpace(scope, view && !aside ? list : null, kept, today)
  const stores = useSpace()
  useEffect(() => stores.watch(), [stores, space.opening])
  const { projects, labels } = knownLists(stores)
  const focus = useFocusSession(scope, space.opening)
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
  const newTask = useNewTask(
    scope,
    aside || (project && !takesTasks(project)) ? 'inbox' : list,
    today,
    inCalendar ? calendar.day : null,
  )
  const [formVisit, setFormVisit] = useState(visit)
  const quickAdd = useForm({ defaultValues: { title: '' } })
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
  const working = focus.shown?.session ?? null
  const stopSession = useStopSession(working)
  const { tellCreated, tellMoved, tellSkipped, ...commands } = useTaskCommands({
    scope,
    selection,
    notes,
    subtasks,
    notice,
    stopsSession: stopSession.stopsSession,
    onUndone(moved, next) {
      if (selectedId === moved) goOnWith(next)
    },
  })
  /** Whether the open list shows the week no more once it is skipped, as the ones of all days. */
  const leavesSkipped = (item: TaskListItem) =>
    inCalendar
      ? !isInCalendar({ ...item, skipped: true }, calendar.completed)
      : !inList(list, today, { ...item, skipped: true }, filter)
  /** The details go on with `next`: the lists do not show the occurrence of before any more. */
  function goOnWith(next: TaskOccurrence) {
    selection.create(asListItem(list, today, next))
    move({ occurrence: next.id })
    // Closed details stay closed.
    if (aside || !view?.detailsHidden) setFound(next.id)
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
  /** Opens a task or a subtask in the list `opens`, null for the open one. */
  const openFound = ({ item, opens }: SearchResult) =>
    afterTitle(() => {
      newTask.close()
      // Another module opens the details beside it, as of any task it does not show.
      selection.choose(item, aside)
      if (item.parent && item.deletedAt === null) navigation.expand(item.parent.taskId, true)
      if (opens && !aside) navigation.showList(opens, item.id)
      else move({ occurrence: item.id })
      setFound(item.id)
    })
  /** Where the user is now, for what waits for an answer: they may have gone on meanwhile. */
  const place = useRef({ visit, kept })
  useLayoutEffect(() => {
    place.current = { visit, kept }
  }, [visit, kept])
  const [configuring, setConfiguring] = useState<
    Parameters<OpenSpace['configurePomodoro']>[0] | null
  >(null)
  if (!view) return <TasksContext value={null}>{children}</TasksContext>

  /** Opens the task of the session where the user is, else in its own list. */
  async function openSession() {
    const owner = focus.shown?.session.owner
    const task = owner && (await readTask(scope, owner.occurrence))
    if (!task) {
      notice.show({ label: 'Не удалось открыть задачу сессии.', undo: null })
      return focusList()
    }
    const item = asListItem(aside ? 'all' : list, today, task)
    const listed = space.items?.some(
      ({ id, children }) => id === item.id || children.some((child) => child.id === item.id),
    )
    openFound({ item, opens: listed ? null : homeOf(item) })
  }

  /** Starts the pomodoro that was configured and tells it; the result is why it did not start. */
  async function launchPomodoro(launch: PomodoroLaunch) {
    const failure = await focus.start('pomodoro', configuring!.occurrence, launch)
    if (failure === null) notice.show({ label: pomodoroStarted, undo: null })
    return failure
  }

  function showCreated(task: TaskOccurrence) {
    if (place.current.visit !== visit || place.current.kept !== kept) return
    // The calendar stays at its month, whatever day the task is planned for, and the focus at its session.
    if (aside) {
      selection.create(asListItem('all', today, task))
      return move({ occurrence: task.id })
    }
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
        showModule: (module) =>
          afterTitle(() => {
            if (module === navigation.module) return
            selection.choose(null)
            newTask.close()
            navigation.showModule(module)
          }),
        openTimeline: () =>
          afterTitle(() => {
            selection.choose(null)
            newTask.close()
            navigation.openTimeline()
          }),
        space: {
          ...space,
          scope,
          found,
          foundOpened,
          focusList,
          listFocus,
          openFound,
          projects,
          projectSession: { project: working?.project ?? null, open: openSession },
          project,
          labels,
          focus,
          async startTool(tool, occurrence) {
            const started = tool === 'pomodoro' ? pomodoroStarted : 'Секундомер запущен'
            notice.show({ label: (await focus.start(tool, occurrence)) ?? started, undo: null })
          },
          configurePomodoro: setConfiguring,
          openSession,
          narrow: (next) =>
            afterTitle(() => {
              selection.choose(null)
              move({ filter: next })
            }),
          async removeLabel(label) {
            const undo = await label.remove()
            if (undo)
              notice.show({
                label: 'Метка удалена',
                undo: { run: undo, failure: 'Не удалось вернуть метку.' },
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
          showDetails(shown) {
            if (!aside && view.detailsHidden === shown) move({ detailsHidden: !shown })
          },
          fields,
          newTask,
          openForm: (day) =>
            afterTitle(() => {
              setFormVisit(visit)
              newTask.open(day)
            }),
          formHere: formVisit === visit,
          quickAdd,
          notice,
          async moveTask(item, day) {
            // It may leave the open list, but not the details.
            selection.hold(item.id)
            const moved = await space.saveMove(moveOf(item, day))
            if (moved) tellMoved(moved)
          },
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
      {stopSession.dialog}
      {/* Above the rows: the task may leave its list, and what was typed stays. */}
      {configuring && (
        <PomodoroLauncher
          scope={scope}
          opening={space.opening}
          occurrence={configuring.occurrence}
          title={configuring.title}
          onStart={launchPomodoro}
          onClose={() => setConfiguring(null)}
          returnFocus={() => {
            if (configuring.from?.isConnected) return configuring.from
            focusList()
            return null
          }}
        />
      )}
    </TasksContext>
  )
})
