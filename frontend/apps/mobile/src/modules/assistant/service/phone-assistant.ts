import { createAssistant } from '@steady/assistant-client'
import { accountStore, issueAssistantToken } from '@/modules/account'
import { tasksFor } from '@/modules/task-space'
import { assistantOrigin, fetchService } from '../api/service'

/**
 * The Assistant of the open account, by the same code as in Electron main. Its scope is the id of the account: once
 * another one is open, or nobody is signed in, nothing more comes of what was asked for before.
 */
export const phoneAssistant = createAssistant({
  origin: assistantOrigin,
  session: {
    taskOwner(scope) {
      const owner = accountStore.workspaceOwner
      if (owner === null || scope !== owner) throw new Error('Контекст задачи изменился.')
      return owner
    },
    issueAssistantToken,
  },
  space: tasksFor,
  fetch: fetchService,
})
