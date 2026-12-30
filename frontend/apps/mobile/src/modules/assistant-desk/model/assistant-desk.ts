import type { AssistantDesk } from '@/modules/assistant'
import type { OpenSpace } from '@/modules/tasks'

/**
 * What the Assistant has to do with the rest of the app: it sees what is open and opens screens. Nothing is seen
 * and nothing opens until #363.
 */
export const assistantDesk = (_space: OpenSpace): AssistantDesk => ({
  seen: () => null,
  openScreen: () => {},
})
