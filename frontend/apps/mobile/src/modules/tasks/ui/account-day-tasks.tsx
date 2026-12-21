import { Text } from 'react-native'
import { useColors } from '@/shared/ui/theme'
import { useAccountDayTasks } from '../model/account-day-tasks'
import { EmptyDay, TaskList, TaskRow } from './task-row'

export function AccountDayTasks({ owner }: { owner: string }) {
  const { tasks, failed, complete } = useAccountDayTasks(owner)
  const colors = useColors()
  if (failed)
    return (
      <Text accessibilityRole="alert" style={{ color: colors.destructive }}>
        Не удалось открыть задачи аккаунта.
      </Text>
    )
  if (!tasks) return null
  if (tasks.length === 0) return <EmptyDay />
  return (
    <>
      {complete.isError && (
        <Text accessibilityRole="alert" style={{ color: colors.destructive }}>
          Не удалось изменить отметку. Повторите попытку.
        </Text>
      )}
      <TaskList label="Задачи аккаунта на сегодня">
        {tasks.map((task) => (
          // Editing an account task is not available yet, so its title opens nothing.
          <TaskRow
            key={task.id}
            title={task.title}
            completed={task.completed}
            delivery={task.delivery}
            onCompletedChange={(completed) => complete.mutate({ id: task.id, completed })}
          />
        ))}
      </TaskList>
    </>
  )
}
