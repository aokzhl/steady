import { createAssistant } from '@steady/assistant-client'
import { accountStore, issueAssistantToken } from '@/modules/account'
import { tasksFor } from '@/modules/task-space'
import { assistantOrigin, fetchService } from '../api/assistant-service'

/**
 * The Assistant of `account` for as long as it is open, by the same code as in Electron main. Its scope is the id of
 * the account. Each sign-in opens an own one, also into the same account: the token is kept in it.
 */
export const openAssistant = (account: string) =>
  createAssistant({
    origin: assistantOrigin,
    session: {
      taskOwner(scope) {
        if (scope !== account || accountStore.workspaceOwner !== account)
          throw new Error('Контекст задачи изменился.')
        return account
      },
      issueAssistantToken,
    },
    space: tasksFor,
    fetch: fetchService,
  })
