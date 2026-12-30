import type { ActiveSession } from '@steady/task-sync'
import { sessionTitle } from '@steady/task-sync/time-session'
import { Alert as SystemDialog } from 'react-native'

/**
 * The session of a task, or of a subtask of it, stops with the task that is deleted, so the user is asked first:
 * whether they agree.
 */
export const askToStop = (session: ActiveSession, { isSubtask }: { isSubtask: boolean }) =>
  new Promise<boolean>((resolve) =>
    SystemDialog.alert(
      `Остановить сессию и удалить ${isSubtask ? 'подзадачу' : 'задачу'}?`,
      `Идёт сессия: ${sessionTitle(session)}. Учтённое время сохранится в истории фокуса.`,
      [
        { text: 'Отмена', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Остановить и удалить', style: 'destructive', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    ),
  )
