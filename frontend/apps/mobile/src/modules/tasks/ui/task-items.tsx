import type { TaskListItem, TaskProject } from '@steady/task-sync'
import { isArchived } from '@steady/task-sync/task-list'
import { childrenShown } from '@steady/task-sync/subtask'
import { observer } from 'mobx-react-lite'
import { memo, useEffect, useRef, useState, type ReactNode } from 'react'
import { checkDelay, strike } from '@/shared/lib/motion'
import { Alert } from '@/shared/ui/alert'
import { useAsked } from '@/shared/ui/checkbox'
import { Fold, FoldingRows, useStaying } from '@/shared/ui/fold'
import type { OpenSpace } from '../model/open-space'
import { ScreenTasks, type RowActions, type ShownRow } from '../model/screen-tasks'
import { markFailed, notRestored, skipFailed, TaskDetails } from './task-details'
import { ChildRow, TaskRow } from './task-row'

/**
 * What the user does with the tasks on a screen that shows `rows`: their marks, and whose details are
 * open. `TaskItem` draws a row with it, `TaskProblems` and `OpenedDetails` the rest.
 */
export function useOpenTasks(space: OpenSpace, rows: readonly ShownRow[] | null) {
  const [tasks] = useState(() => new ScreenTasks(space))
  useEffect(() => tasks.shows(rows))
  return tasks
}

/** How long a row that a mark takes away stays for the mark to be seen, in ms. */
const markSeen = checkDelay + strike.duration!

/** What of a mark moves in its row: the user has just asked for it there. */
export function useAskedMark(id: string, mark: RowActions['mark']) {
  const [asked, ask] = useAsked()
  const staysFor = useStaying()
  return {
    asked,
    /** Null if the tap was not meant for this row, else whether the mark was written. */
    change(completed: boolean) {
      const done = mark(id, completed)
      if (done === null) return null
      // The row may leave with the mark, which is seen first.
      staysFor(markSeen)
      ask(completed)
      return done
    },
  }
}

type TaskProps = {
  item: TaskListItem
  /** The mark as the row shows it. */
  completed: boolean
  asked: boolean | null
  onCompletedChange: (completed: boolean) => void
  /** The day the items were read for. */
  today: string
  /** Whether the user has its subtasks shown. */
  expanded: boolean
  /** The project the row names; null where its group tells it. */
  project: TaskProject | null
  completedAt?: string | null
  actions: RowActions
  /** The rows of its subtasks, each with its key. */
  children: ReactNode
}

/** A task of a list with its subtasks under it while they are shown. */
export const TaskWithSubtasks = ({
  item,
  completed,
  asked,
  onCompletedChange,
  today,
  expanded,
  project,
  completedAt = null,
  actions,
  children,
}: TaskProps) => {
  const shown = childrenShown(item, expanded ? [item.taskId] : [])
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
        completed={completed}
        asked={asked}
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
        onCompletedChange={onCompletedChange}
        onUnskip={() => actions.unskip(item.id)}
        onOpen={() => actions.open(item.id)}
      />
      <Fold open={shown?.open ?? false}>
        <FoldingRows glows>{children}</FoldingRows>
      </Fold>
    </>
  )
}

/** A mark the user has just made, on the `item` of the last list; `written` once the file has it. */
type Made = { completed: boolean; written: TaskListItem | null }

/**
 * The mark of a plain item as the user has just made it, until the list tells its own. After the mark is
 * written the first list tells what holds, whatever that is.
 */
function useMark(item: TaskListItem, mark: RowActions['mark']) {
  const [made, setMade] = useState<Made | null>(null)
  const { asked, change } = useAskedMark(item.id, mark)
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
      const done = change(completed)
      if (done === null) return
      setMade(next)
      void done.then((written) => own(written ? { completed, written: latest.current } : null))
    },
  }
}

/** A task of a screen that is not on the models yet, as the calendar; the list has `ListRow`. */
export const TaskItem = memo(function TaskItem({
  item,
  expanded,
  ...props
}: Pick<TaskProps, 'item' | 'today' | 'project' | 'completedAt' | 'actions'> & {
  /** The tasks whose subtasks show, see `childrenShown`. */
  expanded: readonly string[]
}) {
  const mark = useMark(item, props.actions.mark)
  return (
    <TaskWithSubtasks
      {...props}
      item={item}
      expanded={expanded.includes(item.taskId)}
      completed={mark.completed}
      asked={mark.asked}
      onCompletedChange={mark.onChange}
    >
      {item.children.map((child) => (
        <ChildItem
          key={child.id}
          child={child}
          readOnly={isArchived(item)}
          actions={props.actions}
        />
      ))}
    </TaskWithSubtasks>
  )
})

const ChildItem = ({
  child,
  readOnly,
  actions,
}: {
  child: TaskListItem
  readOnly: boolean
  actions: RowActions
}) => {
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
export const TaskProblems = observer(function TaskProblems({ tasks }: { tasks: ScreenTasks }) {
  if (tasks.details !== null) return null
  const { complete, skip, restore } = tasks
  return (
    <>
      {complete.failed && <Alert>{markFailed}</Alert>}
      {skip.failed && <Alert>{skip.failed.refusal ?? skipFailed}</Alert>}
      {restore.failed && <Alert>{notRestored}</Alert>}
    </>
  )
})

/** The details the user opened over the screen, whose tasks are `items`. */
export const OpenedDetails = observer(function OpenedDetails({
  tasks,
  items,
}: {
  tasks: ScreenTasks
  /** The tasks that keep their details open; null until they are read. */
  items: () => readonly TaskListItem[] | null
}) {
  const { details, space } = tasks
  if (details === null) return null
  const listed = (items() ?? []).flatMap((item) => [item, ...item.children])
  return (
    <TaskDetails
      key={details.opened}
      id={details.id}
      listed={listed.find(({ id }) => id === details.id) ?? null}
      space={space}
      today={space.stores.today}
      commands={tasks}
      onClose={() => tasks.close(details)}
      held={details.held}
      onGoOn={tasks.goOn}
      onOpenParent={({ id }) => tasks.open(id, true)}
      onLeave={(next) => {
        tasks.close()
        next()
      }}
    />
  )
})
