import type { Assistant } from '@steady/stores/assistant'
import History from 'lucide-react-native/icons/history'
import { observer } from 'mobx-react-lite'
import { Keyboard } from 'react-native'
import { IconButton } from '@/shared/ui/icon-button'

/** The clock in the header of the chat: it shows the past chats in place of the open one, and that one again. */
export const HistoryButton = observer(function HistoryButton({
  assistant,
}: {
  assistant: Assistant
}) {
  const { isListShown } = assistant
  return (
    <IconButton
      label="Прошлые чаты"
      icon={History}
      subtle
      iconSize={18}
      isOn={isListShown}
      testID="past-chats-button"
      onPress={() => {
        Keyboard.dismiss()
        assistant.showList(!isListShown)
      }}
    />
  )
})
