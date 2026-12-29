import { useEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { AssistantChat, ShownResult } from '@steady/stores/assistant'
import { pathLabel } from '@steady/task-sync/subtask'
import { taskRowMeta } from '@steady/task-sync/task-row'
import { ProjectDot } from '@/modules/projects'
import { useSpace } from '@/modules/space'
import type { TaskListItem } from '@/shared/api'
import { useAssistant } from '../model/assistant-context'

type ShownTasksProps = {
  shown: Extract<ShownResult, { kind: 'tasks' }>
  watchTasks: AssistantChat['watchTasks']
}

/** The tasks the Assistant shows, as they are now: a row opens the details of its task. */
export const ShownTasks = observer(function ShownTasks({ shown, watchTasks }: ShownTasksProps) {
  const { title } = shown
  // The answer is read anew with the chat: the same tasks need no new watch.
  const references = shown.tasks.join()
  /** Null when they cannot be read; undefined until they are. */
  const [tasks, setTasks] = useState<(TaskListItem | null)[] | null>()
  useEffect(() => watchTasks(references.split(','), setTasks), [watchTasks, references])
  return (
    <section className="assistant-card" aria-label={title}>
      <header>
        <b>{title}</b>
        <small>{shown.tasks.length}</small>
      </header>
      {tasks === null && (
        <p className="assistant-row assistant-row-gone">Не удалось прочитать задачи</p>
      )}
      <ul>
        {tasks?.map((task, index) => (
          <li key={shown.tasks[index]}>
            {task ? (
              <TaskLink task={task} />
            ) : (
              <p className="assistant-row assistant-row-gone">Задачи больше нет</p>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
})

const TaskLink = observer(function TaskLink({ task }: { task: TaskListItem }) {
  const { today } = useSpace()
  const { desk } = useAssistant()
  const { scheduledOn: day, plannedTime: minutes, completed, completedAt, series } = task
  const { schedule } = taskRowMeta({ day, minutes, today, completed, completedAt, series })
  return (
    <button
      type="button"
      className="assistant-row assistant-open"
      onClick={() => desk?.openTask(task)}
    >
      <ProjectDot project={task.project} />
      <span className="assistant-row-body">
        <span className="assistant-row-title">{pathLabel(task)}</span>
        <span className="assistant-row-meta">
          {task.deletedAt === null ? (schedule ?? 'Без даты') : 'Удалена'}
        </span>
      </span>
      <ChevronRight aria-hidden />
    </button>
  )
})
