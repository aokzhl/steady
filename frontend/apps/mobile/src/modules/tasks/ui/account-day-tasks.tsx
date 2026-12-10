import { Checkbox, Host } from '@expo/ui'
import type { TaskOccurrence } from '@steady/task-sync'
import { Pressable, Text, View } from 'react-native'
import { dimensions, spacing, typography, useColors } from '@/shared/ui/theme'
import { useAccountDayTasks } from '../model/account-day-tasks'

function TaskRow({
  task,
  onCompletedChange,
}: {
  task: TaskOccurrence
  onCompletedChange: (completed: boolean) => void
}) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="checkbox"
      // The label carries the state too: Maestro on iOS matches labels, not checkbox states.
      accessibilityLabel={task.title + (task.completed ? ', выполнено' : '')}
      accessibilityState={{ checked: task.completed }}
      onPress={() => onCompletedChange(!task.completed)}
      style={{
        minHeight: 48,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing['space-3'],
        paddingVertical: spacing['space-2'],
      }}
    >
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Host matchContents seedColor={colors.primary}>
          <Checkbox value={task.completed} onValueChange={onCompletedChange} />
        </Host>
      </View>
      <Text
        style={{
          flex: 1,
          color: task.completed ? colors['muted-foreground'] : colors.foreground,
          fontSize: typography.body.size,
          textDecorationLine: task.completed ? 'line-through' : 'none',
        }}
      >
        {task.title}
      </Text>
    </Pressable>
  )
}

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
      {complete.isError && (
        <Text accessibilityRole="alert" style={{ color: colors.destructive }}>
          Не удалось изменить отметку. Повторите попытку.
        </Text>
      )}
      {tasks.map((task) => (
        <TaskRow
          key={task.id}
          task={task}
          onCompletedChange={(completed) => complete.mutate({ id: task.id, completed })}
        />
      ))}
    </View>
  )
}
