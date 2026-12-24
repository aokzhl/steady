import type { TaskListItem, TaskProject } from '@steady/task-sync'
import { isArchived } from '@steady/task-sync/task-list'
import { childrenShown } from '@steady/task-sync/subtask'
import { refusalOf } from '@steady/task-sync/task-refusal'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { AccessibilityInfo } from 'react-native'
import { checkDelay, strike } from '@/shared/lib/motion'
import { useMovingRows } from '@/shared/lib/moving-rows'
import { Alert } from '@/shared/ui/alert'
import { useAsked } from '@/shared/ui/checkbox'
import { Fold, FoldingRows, useStaying } from '@/shared/ui/fold'
import { useTaskCommands } from '../model/task-list'
import { markFailed, notRestored, skipFailed, TaskDetails } from './task-details'
import { ChildRow, TaskRow } from './task-row'
import { useTasks, type Space } from './tasks-provider'

/** The tasks with their subtasks, one after another. */
const flat = (items: readonly TaskListItem[]) => items.flatMap((item) => [item, ...item.children])

/** What the rows of tasks do; the same object as long as their screen is there. */
type RowActions = {
  /** Tells whether the mark was written; null if the tap was not meant for this row. */
  mark: (id: string, completed: boolean) => Promise<boolean> | null
  /** Takes the skip of a week back. */
  unskip: (id: string) => void
  /** Brings a deleted task back by its `taskId`. */
  restore: (taskId: string) => void
  open: (id: string) => void
  /** Shows the subtasks of a task (`taskId`) under it, or hides them. */
  expand: (taskId: string, shown: boolean) => void
  /** Other rows came under the finger: a second quick tap must not mark one of them. */
  moved: () => void
}

/**
 * What the user does with the tasks on a screen that shows `rows`: their marks, and whose details are
 * open. `TaskItem` draws a row with it, `TaskProblems` and `OpenedDetails` the rest.
 */
export function useOpenTasks(space: Space, rows: readonly TaskListItem[] | null) {
  const { expand } = useTasks()
  const commands = useTaskCommands(space.owner)
  const { mutateAsync: complete } = commands.complete
  const { mutate: skip } = commands.skip
  const { mutateAsync: restore } = commands.restore
  const moving = useMovingRows()
  /** The task or the subtask the user marked last, until the rows came without it. */
  const marked = useRef<string | null>(null)
  useEffect(() => {
    if (marked.current === null || !rows || flat(rows).some(({ id }) => id === marked.current))
      return
    marked.current = null
    moving.moved()
  })
  /**
   * Whose details are open; `held` for a task opened from its subtask or found by the search, which
   * the rows may not have. They stay the same ones, `opened` for the first id, when they go on with
   * another day of a series.
   */
  const [details, setDetails] = useState<{ opened: string; id: string; held: boolean } | null>(null)
  const open = useCallback(
    (id: string, held = false) => setDetails({ opened: id, id, held }),
    [setDetails],
  )
  const latestExpand = useRef(expand)
  useEffect(() => {
    latestExpand.current = expand
  })
  const [actions] = useState<RowActions>(() => ({
    mark(id, completed) {
      if (!moving.still()) return null
      marked.current = id
      return complete({ id, completed }).then(
        () => true,
        () => false,
      )
    },
    unskip(id) {
      if (!moving.still()) return
      skip(
        { id, skipped: false },
        { onSuccess: () => AccessibilityInfo.announceForAccessibility('Пропуск снят') },
      )
    },
    restore: (taskId) =>
      void moving.run(() =>
        restore(taskId).then(
          () => true,
          () => false,
        ),
      ),
    open: (id) => open(id),
    expand: (taskId, shown) => latestExpand.current(taskId, shown),
    moved: moving.moved,
  }))
  return { actions, commands, details, setDetails, open }
}

type OpenTasks = ReturnType<typeof useOpenTasks>

/** How long a row that a mark takes away stays for the mark to be seen, in ms. */
const markSeen = checkDelay + strike.duration!

/** A mark the user has just made, on the `item` of the last list; `written` once the file has it. */
type Made = { completed: boolean; written: TaskListItem | null }

/**
 * The mark of a row as the user has just made it, until the list tells its own: the row may leave with the
 * mark, which is seen first. After the mark is written the first list tells what holds, whatever that is.
 */
function useMark(item: TaskListItem, mark: RowActions['mark']) {
  const [made, setMade] = useState<Made | null>(null)
  const [asked, ask] = useAsked()
  const staysFor = useStaying()
  const latest = useRef(item)
  useEffect(() => {
    latest.current = item
  })
  if (made && (made.completed === item.completed || (made.written && made.written !== item)))
    setMade(null)
  return {
    completed: made?.completed ?? item.completed,
    asked,
    onChange(completed: boolean) {
      const next: Made = { completed, written: null }
      const own = (change: Made | null) => setMade((last) => (last === next ? change : last))
      const done = mark(item.id, completed)
      if (done === null) return
      staysFor(markSeen)
      ask(completed)
      setMade(next)
      void done.then((written) => own(written ? { completed, written: latest.current } : null))
    },
  }
}

/** A task of a list with its subtasks under it while they are shown. */
export const TaskItem = memo(function TaskItem({
  item,
  today,
  expanded,
  project,
  completedAt = null,
  actions,
}: {
  item: TaskListItem
  /** The day the items were read for. */
  today: string
  /** The tasks whose subtasks show, see `childrenShown`. */
  expanded: readonly string[]
  /** The project the row names; null where its group tells it. */
  project: TaskProject | null
  completedAt?: string | null
  actions: RowActions
}) {
  const shown = childrenShown(item, expanded)
  const mark = useMark(item, actions.mark)
  return (
    <>
      <TaskRow
        occurrence={item.id}
        title={item.title}
        parent={item.parent}
        progress={item.progress}
        subtasks={shown && { ...shown, onToggle: () => actions.expand(item.taskId, !shown.open) }}
        contextOnly={item.contextOnly}
        priority={item.priority ?? null}
        completed={mark.completed}
        asked={mark.asked}
        skipped={item.skipped}
        day={item.scheduledOn}
        today={today}
        minutes={item.plannedTime}
        series={item.series}
        completedAt={completedAt}
        deleted={
          item.deletedAt === null
            ? null
            : { at: item.deletedAt, restore: () => actions.restore(item.taskId) }
        }
        delivery={item.delivery}
        project={project}
        labels={item.labels}
        // A deleted task of an archived project can still be brought back.
        readOnly={isArchived(item)}
        onCompletedChange={mark.onChange}
        onUnskip={() => actions.unskip(item.id)}
        onOpen={() => actions.open(item.id)}
      />
      <Fold open={shown?.open ?? false}>
        <FoldingRows glows>
          {item.children.map((child) => (
            <ChildItem key={child.id} child={child} readOnly={isArchived(item)} actions={actions} />
          ))}
        </FoldingRows>
      </Fold>
    </>
  )
})

function ChildItem({
  child,
  readOnly,
  actions,
}: {
  child: TaskListItem
  readOnly: boolean
  actions: RowActions
}) {
  const mark = useMark(child, actions.mark)
  return (
    <ChildRow
      child={mark.completed === child.completed ? child : { ...child, completed: mark.completed }}
      asked={mark.asked}
      readOnly={readOnly}
      onCompletedChange={mark.onChange}
      onOpen={() => actions.open(child.id)}
    />
  )
}

/** What could not be done with a row; the details tell it themselves while they are open. */
export function TaskProblems({ tasks: { commands, details } }: { tasks: OpenTasks }) {
  const { complete, skip, restore } = commands
  if (details !== null) return null
  return (
    <>
      {complete.isError && <Alert>{markFailed}</Alert>}
      {skip.isError && <Alert>{refusalOf(skip.error) ?? skipFailed}</Alert>}
      {restore.isError && <Alert>{notRestored}</Alert>}
    </>
  )
}

/** The details the user opened over the screen, whose tasks are `items`. */
export function OpenedDetails({
  tasks: { commands, details, setDetails, open },
  space,
  items,
}: {
  tasks: OpenTasks
  space: Space
  /** The tasks that keep their details open; null until they are read. */
  items: readonly TaskListItem[] | null
}) {
  const { today } = useTasks()
  if (details === null) return null
  return (
    <TaskDetails
      key={details.opened}
      id={details.id}
      listed={flat(items ?? []).find(({ id }) => id === details.id) ?? null}
      space={space}
      today={today}
      {...commands}
      // Another task may be open by the time this one is written.
      onClose={() => setDetails((shown) => (shown === details ? null : shown))}
      held={details.held}
      onGoOn={(from, id) =>
        // They may show another task by now.
        setDetails((shown) => (shown?.id === from ? { ...shown, id } : shown))
      }
      onOpenParent={({ id }) => open(id, true)}
      onLeave={(next) => {
        setDetails(null)
        next()
      }}
    />
  )
}
