import { useEffect, useState } from 'react'
import type { AssistantChat } from '@steady/stores/assistant'

type Listener = Parameters<AssistantChat['watchTasks']>[1]
type Watched = Parameters<Listener>[0]
export type Referred = NonNullable<NonNullable<Watched>[number]>

/** The tasks of a card as they are now; null when they cannot be read, undefined until they are. */
export function useReferred(watchTasks: AssistantChat['watchTasks'], tasks: readonly string[]) {
  // The answer is read anew with the chat: the same tasks need no new watch.
  const references = tasks.join()
  const [referred, setReferred] = useState<Watched>()
  useEffect(() => watchTasks(references.split(','), setReferred), [watchTasks, references])
  return referred
}
