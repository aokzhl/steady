import { isOfWeek } from '@steady/task-sync/series'
import { childrenShown, pathLabel, restoreProblem } from '@steady/task-sync/subtask'
import { isArchived } from '@steady/task-sync/task-list'
import type { TaskListItem, TaskProject } from '@/shared/api'
import { Fold, Rows } from '@/shared/ui/motion'
import { SubtaskRow } from './subtask-row'
import type { TaskDesk } from './task-desk'
import { TaskRow } from './task-row'
import { useTasks } from './tasks-provider'

type ListedTaskProps = {
  item: TaskListItem
  /** The place that shows it, with its details beside it. */
  desk: TaskDesk
  /** The day its days read relative to. */
  today: string
  /** The project the row names; null where its place already does. */
  project: TaskProject | null
  /** The moment of the mark, where it orders the list. */
  completedAt?: string | null
}

/**
 * A task as every place lists it, one of its `Rows`: its row with its commands, and its subtasks under it
 * when open.
 */
export function ListedTask({ item, desk, today, project, completedAt = null }: ListedTaskProps) {
  const { expanded, expand } = useTasks()
  const { space, detailsOf } = desk
  const subtasks = childrenShown(item, expanded)
  return (
    <Fold id={item.id}>
      <TaskRow
        data-task-id={item.id}
        occurrence={item.id}
        // A deleted subtask is a row of its own, with its path.
        title={pathLabel(item)}
        progress={item.progress}
        subtasks={subtasks && { ...subtasks, onToggle: () => expand(item.taskId, !subtasks.open) }}
        contextOnly={item.contextOnly}
        priority={item.priority}
        project={project}
        labels={item.labels}
        readOnly={isArchived(item)}
        completed={item.completed}
        marking={space.isMarking(item.id)}
        onCompletedChange={(completed) => void space.setCompleted(item.id, completed)}
        skip={
          isOfWeek(item)
            ? {
                on: item.skipped,
                set: (skipped) =>
                  void (skipped ? space.skipFromRow(item) : space.setSkipped(item.id, false)),
                onLeave: space.leavesSkipped(item) ? space.focusList : null,
              }
            : null
        }
        day={item.scheduledOn}
        today={today}
        minutes={item.plannedTime}
        series={item.series}
        completedAt={completedAt}
        deleted={
          item.deletedAt === null
            ? null
            : {
                at: item.deletedAt,
                problem: restoreProblem(item),
                restore: async () => {
                  // The row goes away with its button.
                  if (await space.restore.run(item)) space.focusList()
                },
              }
        }
        delivery={item.delivery}
        details={detailsOf(item)}
      />
      {subtasks && (
        <Rows of={item.id}>
          {subtasks.open && (
            <Fold id="subtasks">
              <div role="group" aria-label={'Подзадачи: ' + item.title}>
                <Rows of={item.id}>
                  {item.children.map((child) => (
                    <Fold key={child.id} id={child.id}>
                      <SubtaskRow
                        data-task-id={child.id}
                        subtask={child}
                        readOnly={isArchived(child)}
                        marking={space.isMarking(child.id)}
                        onCompletedChange={(completed) =>
                          void space.setCompleted(child.id, completed)
                        }
                        details={detailsOf(child)}
                      />
                    </Fold>
                  ))}
                </Rows>
              </div>
            </Fold>
          )}
        </Rows>
      )}
    </Fold>
  )
}
