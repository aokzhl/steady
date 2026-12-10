import { Text, View } from 'react-native'
import { dimensions, spacing, typography, useColors } from '@/shared/ui/theme'
import { useAccountDayTasks } from '../model/account-day-tasks'

export function AccountDayTasks({ owner }: { owner: string }) {
  const { tasks, failed } = useAccountDayTasks(owner)
  const colors = useColors()
  if (failed)
    return (
      <Text accessibilityRole="alert" style={{ color: colors.destructive }}>
        Не удалось открыть задачи аккаунта.
      </Text>
    )
  if (!tasks) return null
  if (tasks.length === 0)
    return <Text style={{ color: colors['muted-foreground'] }}>На сегодня задач нет.</Text>
  return (
    <View
      accessibilityLabel="Задачи аккаунта на сегодня"
      style={{
        backgroundColor: colors.card,
        borderRadius: dimensions['surface-radius'],
        paddingHorizontal: spacing['space-4'],
        paddingVertical: spacing['space-2'],
      }}
    >
      {tasks.map((task) => (
        <View
          key={task.id}
          accessible
          accessibilityLabel={task.title + (task.completed ? ', выполнено' : '')}
          style={{ minHeight: 48, justifyContent: 'center', paddingVertical: spacing['space-2'] }}
        >
          <Text
            style={{
              color: task.completed ? colors['muted-foreground'] : colors.foreground,
              fontSize: typography.body.size,
              textDecorationLine: task.completed ? 'line-through' : 'none',
            }}
          >
            {task.title}
          </Text>
        </View>
      ))}
    </View>
  )
}
