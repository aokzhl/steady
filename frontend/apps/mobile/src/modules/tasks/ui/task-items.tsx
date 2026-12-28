import type { TaskListItem, TaskProject } from '@steady/task-sync'
import { isArchived } from '@steady/task-sync/task-list'
import { childrenShown } from '@steady/task-sync/subtask'
import { observer } from 'mobx-react-lite'
import { useEffect, useState, type ReactNode } from 'react'
import { checkDelay, strike } from '@/shared/lib/motion'
import { Alert } from '@/shared/ui/alert'
import { useAsked } from '@/shared/ui/checkbox'
import { Fold, FoldingRows, useStaying } from '@/shared/ui/fold'
import type { OpenSpace } from '../model/open-space'
import { ScreenTasks, type RowActions, type ShownRows } from '../model/screen-tasks'
import { markFailed, notRestored, SkipProblem } from './details-problems'
import { TaskDetails } from './task-details'
import { TaskRow } from './task-row'

/**
 * What the user does with the tasks on a screen: their marks, and whose details are open. They stay open
 * while the screen is of the task, see `ShownRows`. `ListRow` draws a row with it, `TaskProblems` and
 * `OpenedDetails` the rest.
 */
export function useOpenTasks(space: OpenSpace, shown: ShownRows) {
  const [tasks] = useState(() => new ScreenTasks(space))
  useEffect(() => tasks.follow(shown), [tasks, shown])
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

/** What could not be done with a row; the details tell it themselves while they are open. */
export const TaskProblems = observer(function TaskProblems({ tasks }: { tasks: ScreenTasks }) {
  if (tasks.sheet !== null) return null
  const { complete, skip, restore } = tasks.commands
  return (
    <>
      {complete.isFailed && <Alert>{markFailed}</Alert>}
      <SkipProblem skip={skip} />
      {restore.isFailed && <Alert>{notRestored}</Alert>}
    </>
  )
})

/** The details the user opened over the screen. */
export const OpenedDetails = observer(function OpenedDetails({ tasks }: { tasks: ScreenTasks }) {
  const { sheet } = tasks
  return sheet && <TaskDetails key={sheet.key} sheet={sheet} />
})
