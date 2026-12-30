import type { Assistant } from '@steady/stores/assistant'
import ChevronLeft from 'lucide-react-native/icons/chevron-left'
import Plus from 'lucide-react-native/icons/plus'
import { observer } from 'mobx-react-lite'
import { useEffect } from 'react'
import { Text, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import Animated, { useAnimatedStyle } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { NoticeStore } from '@/shared/lib/notice-store'
import { useComing } from '@/shared/ui/coming'
import { IconButton } from '@/shared/ui/icon-button'
import { SheetNotice } from '@/shared/ui/notice'
import { spacing, useColors } from '@/shared/ui/theme'
import { Window } from '@/shared/ui/window'
import { useAssistant } from './assistant-provider'
import { chatMargin } from './chat-text'
import { Composer } from './composer'
import { Consent } from './consent'
import { HistoryButton } from './history-button'
import { Talk } from './talk'

/** The chat with the Assistant over the module it was opened from, while it is open. */
export const AssistantChatScreen = observer(function AssistantChatScreen({
  onSignIn,
}: {
  /** Opens the sign-in of an account whose session is over. */
  onSignIn: () => void
}) {
  const place = useAssistant()
  const { assistant, desk, isShown, close } = place
  const isClosed = assistant?.access === 'closed'
  useEffect(() => {
    // The account has left the beta while it was open.
    if (isClosed) close()
  }, [isClosed, close])
  if (!isShown || !assistant?.isThere) return null
  return (
    <Window onRequestClose={close}>
      <OpenChat
        assistant={assistant}
        notice={desk?.notice ?? null}
        onClose={close}
        onSignIn={onSignIn}
      />
    </Window>
  )
})

type OpenChatProps = {
  assistant: Assistant
  /** What was done with a task over the chat, as its deletion with «Отменить». */
  notice: NoticeStore | null
  onClose: () => void
  onSignIn: () => void
}

const OpenChat = observer(function OpenChat({
  assistant,
  notice,
  onClose,
  onSignIn,
}: OpenChatProps) {
  const { chat, asksConsent } = assistant
  const colors = useColors()
  const { shown, slides, still } = useComing()
  const place = useAnimatedStyle(() => ({
    opacity: slides ? 1 : shown.get(),
    transform: [{ translateY: slides ? `${(1 - shown.get()) * 100}%` : 0 }],
  }))
  useEffect(() => void chat.open(), [chat])
  // Another device or the team may have changed the access.
  useEffect(() => void assistant.refresh(), [assistant])
  return (
    <Animated.View
      nativeID={still}
      testID="assistant"
      accessibilityViewIsModal
      onAccessibilityEscape={onClose}
      style={[{ flex: 1, backgroundColor: colors.background }, place]}
    >
      <Header assistant={assistant} onClose={onClose} />
      {asksConsent ? (
        <Consent assistant={assistant} onLater={onClose} onSignIn={onSignIn} />
      ) : (
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
          <Talk chat={chat} />
          <View>
            {notice && (
              <SheetNotice
                notice={notice}
                style={{
                  ...{ position: 'absolute', bottom: '100%', left: chatMargin, right: chatMargin },
                  alignItems: 'flex-start',
                }}
              />
            )}
          </View>
          <Composer chat={chat} onSignIn={onSignIn} />
        </KeyboardAvoidingView>
      )}
    </Animated.View>
  )
})

const Header = ({ assistant, onClose }: Pick<OpenChatProps, 'assistant' | 'onClose'>) => {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  return (
    <View
      style={{
        paddingTop: insets.top + spacing['space-2'],
        paddingBottom: spacing['space-2'],
        paddingLeft: Math.max(insets.left, 10),
        paddingRight: Math.max(insets.right, 10),
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing['space-2'],
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
      }}
    >
      <IconButton label="Назад" icon={ChevronLeft} testID="close-assistant" onPress={onClose} />
      <Text
        accessibilityRole="header"
        numberOfLines={1}
        maxFontSizeMultiplier={1.6}
        style={{ flex: 1, color: colors.foreground, fontSize: 17, fontWeight: '600' }}
      >
        Ассистент
      </Text>
      <HistoryButton assistant={assistant} />
      <IconButton
        label="Новый чат"
        icon={Plus}
        subtle
        iconSize={18}
        testID="new-chat"
        onPress={() => assistant.newChat()}
      />
    </View>
  )
}
