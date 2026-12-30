import { observer } from 'mobx-react-lite'
import { createContext, use, useEffect, useMemo, type PropsWithChildren } from 'react'
import { AssistantProvider, useAssistant } from '@/modules/assistant'
import { useSettingsPlace } from '@/modules/settings'
import { OpenedDetails, useRestoredTasks } from '@/modules/tasks'
import { OpenDesk } from '../model/assistant-desk'

const DeskContext = createContext<OpenDesk | null>(null)

type AssistantDeskProviderProps = PropsWithChildren<{
  /** Opens the page of the account; the same function each time. */
  onAccount: () => void
}>

/** The Assistant of the open account, which every module opens over itself. */
export const AssistantDeskProvider = observer(function AssistantDeskProvider({
  onAccount,
  children,
}: AssistantDeskProviderProps) {
  const space = useRestoredTasks()?.space ?? null
  const settings = useSettingsPlace()
  const desk = useMemo(
    () => space && new OpenDesk({ space, settings, onAccount }),
    [space, settings, onAccount],
  )
  return (
    <AssistantProvider
      account={space && space.owner !== 'guest' ? space.owner : null}
      place={space?.stores.place ?? null}
      desk={desk}
    >
      <DeskContext value={desk}>{children}</DeskContext>
    </AssistantProvider>
  )
})

/** The details of the task that was opened from the chat, over it. */
export const TaskOverChat = observer(function TaskOverChat() {
  const desk = use(DeskContext)
  const { isShown } = useAssistant()
  useEffect(() => {
    if (isShown) return desk?.openOver()
  }, [desk, isShown])
  return desk && <OpenedDetails tasks={desk.tasks} />
})
