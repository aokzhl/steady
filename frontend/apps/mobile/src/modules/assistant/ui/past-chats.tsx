import { failureReason, type Assistant, type PastChat } from '@steady/stores/assistant'
import { pastDayLabel } from '@steady/task-sync/task-row'
import ChevronLeft from 'lucide-react-native/icons/chevron-left'
import Trash2 from 'lucide-react-native/icons/trash-2'
import { observer } from 'mobx-react-lite'
import { useEffect, useState } from 'react'
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useSpace } from '@/modules/space'
import { onReturn } from '@/shared/lib/app-return'
import { useCommand } from '@/shared/lib/use-command'
import { IconButton } from '@/shared/ui/icon-button'
import { largestValue, spacing, touchTarget, typography, useColors } from '@/shared/ui/theme'
import { AskDialog } from './ask-dialog'
import { chatMargin, largeLetters, largestHeading, told } from './chat-text'

/** How wide the mockups draw the buttons of the list; the touch target reaches past them. */
const drawnButton = 32
const buttonSlop = (touchTarget - drawnButton) / 2

/** «Прошлые чаты» in place of the open one: opens and deletes them. */
export const PastChats = observer(function PastChats({ assistant }: { assistant: Assistant }) {
  const { pastChats, listProblem } = assistant
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const [asked, setAsked] = useState<PastChat | null>(null)
  // Another device may have deleted one or begun another meanwhile.
  useEffect(() => onReturn(() => void assistant.readList()), [assistant])
  const status = listProblem
    ? failureReason('Не удалось обновить список.', listProblem)
    : !pastChats
      ? 'Открываю список…'
      : pastChats.length === 0
        ? 'Прошлых чатов нет'
        : null
  return (
    <ScrollView
      testID="past-chats"
      alwaysBounceVertical={false}
      style={{ flex: 1 }}
      contentContainerStyle={{
        gap: spacing['space-2'],
        paddingTop: spacing['space-3'],
        paddingBottom: insets.bottom + spacing['space-3'],
        paddingLeft: Math.max(insets.left, chatMargin),
        paddingRight: Math.max(insets.right, chatMargin),
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing['space-1'] - buttonSlop,
          marginLeft: -spacing['space-2'] - buttonSlop,
          marginVertical: -buttonSlop,
        }}
      >
        <IconButton
          label="Вернуться к чату"
          icon={ChevronLeft}
          iconSize={16}
          testID="back-to-chat"
          onPress={() => assistant.showList(false)}
        />
        <Text
          accessibilityRole="header"
          maxFontSizeMultiplier={largestHeading}
          style={{
            flexShrink: 1,
            color: colors.foreground,
            fontSize: typography.body.size + 1,
            fontWeight: '600',
          }}
        >
          Прошлые чаты
        </Text>
      </View>
      {status && <Text style={{ ...told, color: colors['muted-foreground'] }}>{status}</Text>}
      {pastChats && pastChats.length > 0 && (
        <View style={{ borderTopWidth: 1, borderTopColor: colors.border }}>
          {pastChats.map((chat) => (
            <ChatRow key={chat.id} {...{ assistant, chat }} onDelete={() => setAsked(chat)} />
          ))}
        </View>
      )}
      {asked && (
        <DeletionDialog assistant={assistant} chat={asked} onClose={() => setAsked(null)} />
      )}
    </ScrollView>
  )
})

type ChatRowProps = { assistant: Assistant; chat: PastChat; onDelete: () => void }

const ChatRow = observer(function ChatRow({
  assistant,
  chat: { id, title, lastMessageAt },
  onDelete,
}: ChatRowProps) {
  const colors = useColors()
  const { today } = useSpace()
  // In a line of large letters there would be a word or two of it.
  const isLarge = useWindowDimensions().fontScale > largeLetters
  const isOpen = id === assistant.chat.id
  const used = isOpen ? 'Открыт сейчас' : pastDayLabel(lastMessageAt, today)
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${used}`}
        accessibilityState={{ selected: isOpen }}
        testID="past-chat"
        onPress={() => assistant.openChat(id)}
        style={({ pressed }) => ({
          flex: 1,
          gap: 2,
          paddingVertical: 10,
          paddingHorizontal: 2,
          backgroundColor: pressed ? colors.accent : 'transparent',
        })}
      >
        <Text
          numberOfLines={isLarge ? 3 : 1}
          maxFontSizeMultiplier={largestValue}
          style={{
            color: colors.foreground,
            fontSize: typography.body.size,
            lineHeight: typography.body.lineHeight,
            fontWeight: isOpen ? '600' : '400',
          }}
        >
          {title}
        </Text>
        <Text
          maxFontSizeMultiplier={largestValue}
          style={{ color: colors['muted-foreground'], fontSize: 12, lineHeight: 18 }}
        >
          {used}
        </Text>
      </Pressable>
      <View style={{ marginRight: -buttonSlop }}>
        <IconButton
          label={`Удалить чат «${title}»`}
          icon={Trash2}
          subtle
          iconSize={16}
          testID="delete-chat"
          onPress={onDelete}
        />
      </View>
    </View>
  )
})

type DeletionDialogProps = { assistant: Assistant; chat: PastChat; onClose: () => void }

const DeletionDialog = ({ assistant, chat: { id, title }, onClose }: DeletionDialogProps) => {
  const deletion = useCommand(assistant.deleteChat, { onDone: onClose })
  return (
    <AskDialog
      title="Удалить чат?"
      text={`«${title}» исчезнет на всех устройствах, вернуть его нельзя. Задачи не изменятся.`}
      verb="Удалить"
      cancel="Оставить"
      command={deletion}
      notDone="Не удалось удалить чат."
      onConfirm={() => void deletion.run(id)}
      onClose={onClose}
    />
  )
}
