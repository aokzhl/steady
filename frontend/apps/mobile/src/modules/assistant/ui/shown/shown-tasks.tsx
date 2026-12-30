import { moveOverdue, type AssistantChat, type ShownResult } from '@steady/stores/assistant'
import type { ReferredTask } from '@steady/task-sync'
import { pathLabel } from '@steady/task-sync/subtask'
import { isOverdue, taskRowMeta } from '@steady/task-sync/task-row'
import { observer } from 'mobx-react-lite'
import { ProjectDot } from '@/modules/projects'
import { useSpace } from '@/modules/space'
import { Action } from '@/shared/ui/action'
import { useReferred } from '../../model/use-referred'
import { Card, CardTitle } from '../card'
import { NoTask, TaskLink } from './task-link'

type ShownTasksProps = {
  shown: Extract<ShownResult, { kind: 'tasks' }>
  watchTasks: AssistantChat['watchTasks']
  /** Sends the next message; null once there is one, or while nothing can be sent at all. */
  onAsk: ((text: string) => void) | null
  isReady: boolean
}

/** The tasks the Assistant shows, as they are now: a row opens the details of its task. */
export const ShownTasks = observer(function ShownTasks({
  shown,
  watchTasks,
  onAsk,
  isReady,
}: ShownTasksProps) {
  const { today } = useSpace()
  const tasks = useReferred(watchTasks, shown.tasks)
  const hasOverdue = tasks?.some((task) => task && isOverdue(task.item, today))
  return (
    <>
      <Card testID="shown-tasks">
        <CardTitle size={shown.tasks.length}>{shown.title}</CardTitle>
        {tasks === null && <NoTask>Не удалось прочитать задачи</NoTask>}
        {tasks?.map((task, index) =>
          task ? (
            <TaskRow key={shown.tasks[index]} task={task.item} />
          ) : (
            <NoTask key={shown.tasks[index]}>Задачи больше нет</NoTask>
          ),
        )}
      </Card>
      {onAsk && hasOverdue && (
        <Action
          label={moveOverdue}
          variant="secondary"
          // So it has one line on most phones.
          room="narrow"
          disabled={!isReady}
          testID="move-overdue"
          onPress={() => onAsk(moveOverdue)}
        />
      )}
    </>
  )
})

const TaskRow = observer(function TaskRow({ task }: { task: ReferredTask['item'] }) {
  const { today } = useSpace()
  const { scheduledOn: day, plannedTime: minutes, completed, completedAt, series } = task
  const { schedule } = taskRowMeta({ day, minutes, today, completed, completedAt, series })
  const title = pathLabel(task)
  const meta = task.deletedAt === null ? (schedule ?? 'Без даты') : 'Удалена'
  return (
    <TaskLink
      occurrence={task.id}
      label={`${title}, ${meta}`}
      mark={<ProjectDot color={task.project?.color ?? null} inbox={!task.project} />}
      isBold
      meta={meta}
    >
      {title}
    </TaskLink>
  )
})
