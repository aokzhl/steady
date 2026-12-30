import type { AssistantChat } from '@steady/stores/assistant'
import type { ReferredTask } from '@steady/task-sync'
import { useEffect, useState } from 'react'

/** The tasks of a card as they are now; null when they cannot be read, undefined until they are. */
export function useReferred(watchTasks: AssistantChat['watchTasks'], tasks: readonly string[]) {
  // The answer is read anew with the chat: the same tasks need no new watch.
  const references = tasks.join()
  const [referred, setReferred] = useState<(ReferredTask | null)[] | null>()
  useEffect(() => watchTasks(references.split(','), setReferred), [watchTasks, references])
  return referred
}
