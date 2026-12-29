import type { AskedScreen, Seen } from '@steady/stores/assistant'
import type { TaskListItem } from '@/shared/api'

/** The rest of the window, as far as the Assistant sees and opens it. */
export type AssistantDesk = {
  /** What the user has open, observably. */
  seen: () => Seen | null
  openTask: (task: TaskListItem) => void
  openScreen: (screen: AskedScreen) => void
}
