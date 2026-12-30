import type { AssistantChat, ShownResult } from '@steady/stores/assistant'
import type { ReferredTask } from '@steady/task-sync'
import { pathLabel } from '@steady/task-sync/subtask'
import { taskRowMeta } from '@steady/task-sync/task-row'
import { observer } from 'mobx-react-lite'
import { Text } from 'react-native'
import { ProjectDot } from '@/modules/projects'
import { useSpace } from '@/modules/space'
import { useColors } from '@/shared/ui/theme'
import { useReferred } from '../../model/use-referred'
import { Card, CardTitle } from '../card'
import { said } from '../chat-text'
import { NoTask, TaskLink } from './task-link'

type ShownTasksProps = {
  shown: Extract<ShownResult, { kind: 'tasks' }>
  watchTasks: AssistantChat['watchTasks']
}

/** The tasks the Assistant shows, as they are now: a row opens the details of its task. */
export const ShownTasks = ({ shown, watchTasks }: ShownTasksProps) => {
  const tasks = useReferred(watchTasks, shown.tasks)
  return (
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
  )
}

const TaskRow = observer(function TaskRow({ task }: { task: ReferredTask['item'] }) {
  const colors = useColors()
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
      meta={meta}
    >
      <Text style={{ ...said, color: colors.foreground, fontWeight: '500' }}>{title}</Text>
    </TaskLink>
  )
})
