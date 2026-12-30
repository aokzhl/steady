import type { Assistant } from '@steady/stores/assistant'
import ChevronLeft from 'lucide-react-native/icons/chevron-left'
import Plus from 'lucide-react-native/icons/plus'
import { observer } from 'mobx-react-lite'
import { useEffect } from 'react'
import { Keyboard, Text, useWindowDimensions, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import Animated, { useAnimatedStyle } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { SessionButton, useFocus } from '@/modules/focus'
import type { NoticeStore } from '@/shared/lib/notice-store'
import { useComing } from '@/shared/ui/coming'
import { IconButton } from '@/shared/ui/icon-button'
import { SheetNotice } from '@/shared/ui/notice'
import { spacing, touchTarget, useColors } from '@/shared/ui/theme'
import { Window } from '@/shared/ui/window'
import { useAssistant } from './assistant-provider'
import { chatMargin } from './chat-text'
import { Composer, ReadOnlyBar } from './composer'
import { Consent } from './consent'
import { HistoryButton } from './history-button'
import { PastChats } from './past-chats'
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
  /** The system back: from the past chats to the open one, and only then to where the chat was opened. */
  const leave = () => (assistant.isListShown ? assistant.showList(false) : close())
  return (
    <Window onRequestClose={leave}>
      <OpenChat
        assistant={assistant}
        notice={desk?.notice ?? null}
        onLeave={leave}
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
  /** The system back. */
  onLeave: () => void
  onClose: () => void
  onSignIn: () => void
}

const OpenChat = observer(function OpenChat({
  assistant,
  notice,
  onLeave,
  onClose,
  onSignIn,
}: OpenChatProps) {
  const { chat, asksConsent, isListShown } = assistant
  const colors = useColors()
  const { shown, slides, still } = useComing()
  const place = useAnimatedStyle(() => ({
    opacity: slides ? 1 : shown.get(),
    transform: [{ translateY: slides ? `${(1 - shown.get()) * 100}%` : 0 }],
  }))
  useEffect(() => {
    if (isListShown) return
    void chat.open()
    // Another device may have gone on with it.
    void chat.catchUp()
  }, [chat, isListShown])
  useEffect(() => {
    // Another device or the team may have changed the access.
    void assistant.refresh()
    return () => assistant.showList(false)
  }, [assistant])
  return (
    <Animated.View
      nativeID={still}
      testID="assistant"
      accessibilityViewIsModal
      onAccessibilityEscape={onLeave}
      style={[{ flex: 1, backgroundColor: colors.background }, place]}
    >
      <Header assistant={assistant} onClose={onClose} />
      {isListShown ? (
        <PastChats assistant={assistant} />
      ) : asksConsent ? (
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
          {chat.isReadOnly ? (
            <ReadOnlyBar chat={chat} onTurnOn={() => assistant.askConsent()} onSignIn={onSignIn} />
          ) : (
            <Composer chat={chat} onSignIn={onSignIn} />
          )}
        </KeyboardAvoidingView>
      )}
    </Animated.View>
  )
})

/** How much the title and the time of the session grow with the letters of the system. */
const largestInBar = 1.6
/** The width of both at the usual size, and of all that stands beside them in the bar, with its three buttons. */
const lettersInBar = 127
const besideLetters = 3 * touchTarget + 112

const Header = observer(function Header({
  assistant,
  onClose,
}: Pick<OpenChatProps, 'assistant' | 'onClose'>) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { desk } = useAssistant()
  const { session, openFocus } = useFocus()
  const { width, fontScale } = useWindowDimensions()
  // Else the session takes the place of the title, as in the bar of the modules.
  const hasRoom = width >= besideLetters + lettersInBar * Math.min(fontScale, largestInBar)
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
      {(session === null || hasRoom) && (
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          maxFontSizeMultiplier={largestInBar}
          style={{ flexShrink: 1, color: colors.foreground, fontSize: 17, fontWeight: '600' }}
        >
          Ассистент
        </Text>
      )}
      {session && (
        <View style={{ marginLeft: 6 }}>
          <SessionButton
            session={session}
            onPress={() => {
              Keyboard.dismiss()
              openFocus(() => desk?.openScreen({ kind: 'module', module: 'focus' }, onClose))
            }}
          />
        </View>
      )}
      <View style={{ marginLeft: 'auto', flexDirection: 'row', gap: spacing['space-2'] }}>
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
    </View>
  )
})
