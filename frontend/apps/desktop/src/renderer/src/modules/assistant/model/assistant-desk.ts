import type { AskedScreen, Seen } from '@steady/stores/assistant'
import type { TaskListItem } from '@/shared/api'

/** The rest of the window, as far as the Assistant sees and opens it. */
export type AssistantDesk = {
  /** What the user has open, observably. */
  seen: () => Seen | null
  openTask: (task: TaskListItem) => void
  /**
   * Whether to stop the session with the deletion of the tasks, asked as the details do: true once the user has
   * agreed, false when it is of none of them, null to leave everything as it is.
   */
  stopsSession: (
    tasks: readonly { taskId: string; parent: object | null }[],
  ) => Promise<boolean | null>
  openScreen: (screen: AskedScreen) => void
}
