import Sparkles from 'lucide-react-native/icons/sparkles'
import { observer } from 'mobx-react-lite'
import { IconButton } from '@/shared/ui/icon-button'
import { useAssistant } from './assistant-provider'

/**
 * The icon in the header of the details that opens the chat about their task; nothing for whoever may not use the
 * Assistant. `onOpen` leaves the fields of the details first.
 */
export const TaskAssistant = observer(function TaskAssistant({ onOpen }: { onOpen: () => void }) {
  const { assistant, showWithTask } = useAssistant()
  if (!assistant?.isThere) return null
  return (
    <IconButton
      label="Ассистент"
      icon={Sparkles}
      iconSize={16}
      testID="task-assistant"
      onPress={() => {
        onOpen()
        showWithTask()
      }}
    />
  )
})
