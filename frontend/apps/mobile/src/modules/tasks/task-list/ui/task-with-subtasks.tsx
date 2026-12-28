import type { TaskListItem, TaskProject } from '@steady/task-sync'
import { isArchived } from '@steady/task-sync/task-list'
import { childrenShown } from '@steady/task-sync/subtask'
import type { ReactNode } from 'react'
import { checkDelay, strike } from '@/shared/lib/motion'
import { useAsked } from '@/shared/ui/checkbox'
import { Fold, FoldingRows, useStaying } from '@/shared/ui/fold'
import type { RowActions } from '../../commons/model/rows'
import { TaskRow } from './task-row'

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
