import { useMutation } from '@tanstack/react-query'
import { createContext, use, useEffect, useMemo, useState, type ReactNode } from 'react'
import { firstView } from '@steady/task-sync/view-state'
import { groupOf, listAfterAdding } from '@steady/task-sync/task-list'
import {
  deleteTask,
  discardRefusedTask,
  restoreTask,
  undoTaskCreation,
  type TaskDetails,
  type TaskList,
  type TaskListItem,
  type TaskOccurrence,
  type TaskSchedule,
  type ViewState,
} from '@/shared/api'
import { useNewTask } from '../model/new-task'
import { useNotes, type Notes } from '../model/notes'
import { useNotice } from '../model/notice'
import { useSelection } from '../model/selection'
import { useSelectedDetails, useTaskSpace } from '../model/task-space'
import { useTitleEdit, type TitleEdit } from '../model/title-edit'
import { useToday } from '../model/today'
import { useViewState } from '../model/view-state'

/** Where the user is in the tasks: the list, the selected task and the sidebar. */
type Navigation = {
  /** The current local day, which the lists are watched for. */
  today: string
  list: TaskList
  /** Opens `list`, with `occurrence` selected if given. */
  showList: (list: TaskList, occurrence?: string) => void
  /** Counts the choices of a list; each one leaves the details for the list. */
  visit: number
  sidebarHidden: boolean
  toggleSidebar: () => void
}

type OpenSpace = ReturnType<typeof useTaskSpace> & {
  /**
   * The selected task: the last selected one while the list shows it. Without it the first task
   * takes its place and is selected from then on. A task the user still works with stays selected
   * also while the list does not show it, and one they removed leaves none; see `useSelection`.
   */
  selected: TaskListItem | null
  select: (id: string) => void
  /** The delivery of each field of the selected task; null until it is known. */
  deliveries: TaskDetails['deliveries'] | null
  /** The revision of the title `selected` shows; undefined until it is known. */
  titleRevision: number | undefined
  /** The revision of the schedule `selected` shows, as `titleRevision`. */
  scheduleRevision: number | undefined
  /** The notes being written, also of tasks that are not selected any more. */
  notes: Notes
  /**
   * Keeps the selected task while the user is in the middle of changing it: another device may take
   * it out of the list meanwhile.
   */
  hold: () => void
  /** The note of the selected task with its revision; null until it is known. */
  storedNote: { note: string | null; revision: number } | null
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
  remove: Command
  /** Removes a task whose creation Focus refused from this Mac; its details close with it. */
  discard: Command
  /** Brings a deleted task back; its details stay open with it. */
  restore: Command
  /** Tells about an edit of the title of the selected task, null once there is none. */
  setTitleEdit: (edit: TitleEdit | null) => void
  /** Runs what leaves the selected task once an edit of its title is saved, else stays at it. */
  afterTitle: (action: () => void) => void
  /**
   * Reads the tasks and the place anew after they could not be read; with `keepList`, as for a
   * title typed for the day of the list, the list stays.
   */
  retry: (keepList: boolean) => void
}

/** A command on a task as a whole. */
type Command = {
  /** Runs it; true once it is done. */
  run: (task: TaskOccurrence) => Promise<boolean>
  /** The occurrence it failed for the last time; null after it was done. */
  failed: string | null
}

type Tasks = Navigation & { space: OpenSpace | null }

const TasksContext = createContext<Tasks | null | undefined>(undefined)

/** The tasks of the window; null until the place the user left them at is known. */
export function useRestoredTasks() {
  const tasks = use(TasksContext)
  if (tasks === undefined) throw new Error('Tasks are read outside TasksProvider')
  return tasks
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

function useNavigation(view: ViewState, move: (change: Partial<ViewState>) => void): Navigation {
  const today = useToday()
  const [visit, setVisit] = useState(0)
  return {
    today,
    list: view.list,
    showList(list, occurrence) {
      setVisit((visits) => visits + 1)
      move(occurrence === undefined ? { list } : { list, occurrence })
    },
    visit,
    sidebarHidden: view.sidebarHidden,
    toggleSidebar: () => move({ sidebarHidden: !view.sidebarHidden }),
  }
}

/** The window without a space, as when the account cannot be read: a place it does not keep. */
function NoSpace({ children }: { children: ReactNode }) {
  const [view, setView] = useState(firstView)
  const navigation = useNavigation(view, (change) => setView({ ...view, ...change }))
  return <TasksContext value={{ ...navigation, space: null }}>{children}</TasksContext>
}

/** A task just created as `list` will show it. */
function asListItem(list: TaskList, today: string, task: TaskOccurrence): TaskListItem {
  const { priority = null, scheduledOn = null, plannedTime = null } = task
  const { completedAt = null, deletedAt = null } = task
  const fields = { priority, scheduledOn, plannedTime, completedAt, deletedAt }
  return { ...task, ...fields, group: groupOf(list, today, task) }
}

function useCommand(command: (task: TaskOccurrence) => Promise<void>): Command {
  const mutation = useMutation({
    mutationFn: command,
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })
  return {
    async run(task) {
      // A second press while it runs is the same command.
      if (mutation.isPending) return false
      try {
        await mutation.mutateAsync(task)
        return true
      } catch {
        return false
      }
    },
    failed: mutation.isError ? mutation.variables.id : null,
  }
}

function OpenTasks({ scope, children }: { scope: string; children: ReactNode }) {
  const { view, known, restore: restoreView, move } = useViewState(scope)
  const navigation = useNavigation(view ?? firstView, move)
  const { list, today } = navigation
  const space = useTaskSpace(scope, view && list, today)
  const newTask = useNewTask(scope, list, today)
  const { editing, setTitleEdit, afterTitle } = useTitleEdit()
  const notes = useNotes(scope)
  const notice = useNotice()
  const selection = useSelection(view?.occurrence ?? null, space.items, editing)
  const selectedId = selection.selected?.id ?? null
  const details = useSelectedDetails(scope, selectedId, space.opening)
  const storedNote = useMemo(
    () => details && { note: details.note, revision: details.revisions.note },
    [details],
  )
  // The list does not follow a task it does not show; the details do.
  const selected =
    selection.standsIn && details ? asListItem(list, today, details) : selection.selected
  // The first task shown in place of one the list does not have is selected: neither a task that
  // comes before it now nor the return of the previous one changes the open details. A place that
  // was not read keeps what it holds until the user chooses.
  const replaced = known && selectedId !== null && selectedId !== view?.occurrence
  useEffect(() => {
    if (replaced) move({ occurrence: selectedId })
  }, [replaced, selectedId, move])
  /** Runs a command that takes a task away; its details stay until the task is gone. */
  async function takeAway({ id, taskId }: TaskOccurrence, command: typeof deleteTask) {
    selection.hold(id)
    await command(scope, taskId)
    selection.remove(id)
  }
  /** A command that leaves nothing of a task, with what is typed in its note. */
  const withNote =
    (command: typeof deleteTask): typeof deleteTask =>
    async (scope, taskId) => {
      await command(scope, taskId)
      notes.drop(taskId)
    }
  /** Restores a task and saves what a deletion on another device met in its note. */
  async function bringBack({ taskId }: TaskOccurrence) {
    await restoreTask(scope, taskId)
    await notes.save(taskId)
  }
  const remove = useCommand(async (task) => {
    // A deleted task takes no changes: what is typed in its note goes first.
    await notes.save(task.taskId)
    await takeAway(task, deleteTask)
    notice.show({
      label: 'Задача перемещена в «Удалённые»',
      failure: 'Не удалось восстановить задачу.',
      undo: () => bringBack(task),
    })
  })
  const discard = useCommand((task) => takeAway(task, withNote(discardRefusedTask)))
  const restore = useCommand(async (task) => {
    selection.hold(task.id)
    await bringBack(task)
  })
  if (!view) return <TasksContext value={null}>{children}</TasksContext>

  function showCreated(task: TaskOccurrence) {
    const next = listAfterAdding(list, today, task)
    selection.create(asListItem(next, today, task))
    move({ list: next, occurrence: task.id })
  }
  function tellCreated(task: TaskOccurrence) {
    notice.show({
      label: 'Задача создана',
      failure: 'Не удалось отменить добавление.',
      undo: () => takeAway(task, withNote(undoTaskCreation)),
    })
  }
  return (
    <TasksContext
      value={{
        ...navigation,
        showList: (list, occurrence) =>
          afterTitle(() => {
            selection.choose(occurrence ?? null)
            navigation.showList(list, occurrence)
          }),
        space: {
          ...space,
          selected,
          select(occurrence) {
            selection.choose(occurrence)
            if (occurrence !== view.occurrence) move({ occurrence })
          },
          deliveries: details?.deliveries ?? null,
          // The list and the details arrive apart: a revision belongs to its own title only.
          titleRevision:
            details && details.title === selected?.title ? details.revisions.title : undefined,
          scheduleRevision:
            details &&
            details.scheduledOn === selected?.scheduledOn &&
            details.plannedTime === selected.plannedTime
              ? details.revisions.schedule
              : undefined,
          saveSchedule(occurrence: string, schedule: TaskSchedule, basedOn: number | undefined) {
            // On another day the task leaves the list, but not the details.
            selection.hold(occurrence)
            return space.saveSchedule(occurrence, schedule, basedOn)
          },
          notes,
          storedNote,
          hold() {
            if (selectedId !== null) selection.hold(selectedId)
          },
          newTask,
          notice,
          added(task) {
            tellCreated(task)
            // An edit the user has not finished keeps its task, unless the list has to change.
            if (!editing || listAfterAdding(list, today, task) !== list)
              afterTitle(() => showCreated(task))
          },
          created(task) {
            tellCreated(task)
            showCreated(task)
          },
          remove,
          discard,
          restore,
          setTitleEdit,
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
