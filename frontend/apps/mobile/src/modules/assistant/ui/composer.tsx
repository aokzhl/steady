import { blockedReason, longestMessage, type AssistantChat } from '@steady/stores/assistant'
import ArrowUp from 'lucide-react-native/icons/arrow-up'
import CircleAlert from 'lucide-react-native/icons/circle-alert'
import type { LucideIcon } from 'lucide-react-native'
import Square from 'lucide-react-native/icons/square'
import WifiOff from 'lucide-react-native/icons/wifi-off'
import { observer } from 'mobx-react-lite'
import { useState, type PropsWithChildren } from 'react'
import { Platform, Text, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useKeyboardShown } from '@/shared/lib/keyboard-shown'
import { Action } from '@/shared/ui/action'
import { Input } from '@/shared/ui/input'
import { Press } from '@/shared/ui/press'
import { homeIndicator, spacing, touchTarget, useColors } from '@/shared/ui/theme'
import { largeLetters, said, told } from './chat-text'
import { SeenContext } from './seen-context'

/** How high the mockups draw the button beside the field. */
const buttonSize = 36
/** Letters larger than this would leave the talk no room over the field. */
const largestLetters = 2

/** How far the field stands from the edge: on iPhone as far as the bar of the places, over the home indicator. */
const bottomRoom = (inset: number) =>
  Platform.OS === 'ios'
    ? Math.max(inset - homeIndicator, spacing['space-3'])
    : inset + spacing['space-1']

type ComposerProps = { chat: AssistantChat; onSignIn: () => void }

/**
 * The field for a message with «Отправить» or «Остановить», and over it why nothing can be sent. The return key
 * begins a new line: only the button sends.
 */
export const Composer = observer(function Composer({ chat, onSignIn }: ComposerProps) {
  const colors = useColors()
  const { height, fontScale } = useWindowDimensions()
  const [focused, setFocused] = useState(false)
  const { blocked, isReplying } = chat
  const reason = blockedReason(chat)
  const line = said.lineHeight * Math.min(fontScale, largestLetters)
  return (
    <Place>
      {reason && (
        <Reason icon={blocked === 'offline' ? WifiOff : CircleAlert} text={reason}>
          {blocked === 'signIn' && <SignIn onPress={onSignIn} />}
        </Reason>
      )}
      <View
        style={{
          gap: spacing['space-1'],
          paddingVertical: 7,
          paddingLeft: spacing['space-3'],
          paddingRight: 7,
          borderWidth: 1,
          borderColor: focused ? colors.ring : colors.input,
          borderRadius: 14,
          backgroundColor: colors.card,
        }}
      >
        <SeenContext chat={chat} largestLetters={largestLetters} />
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6 }}>
          <Input
            multiline
            accessibilityLabel="Сообщение Ассистенту"
            testID="assistant-message"
            placeholder="Спросите или попросите…"
            placeholderTextColor={colors['muted-foreground']}
            maxLength={longestMessage}
            maxFontSizeMultiplier={largestLetters}
            value={chat.draft}
            onChangeText={chat.type}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            style={{
              flex: 1,
              minHeight: buttonSize,
              // A few lines, and then it scrolls: the talk stays over it, also with the keyboard.
              maxHeight: Math.max(Math.min(5 * line, height / 5), 2 * line),
              paddingTop: 7,
              paddingBottom: 7,
              paddingHorizontal: 0,
              color: colors.foreground,
              fontSize: 16,
              lineHeight: said.lineHeight,
              letterSpacing: 0,
              textAlignVertical: 'center',
            }}
          />
          {isReplying ? (
            <RoundButton
              label="Остановить"
              testID="stop-reply"
              icon={Square}
              isQuiet
              disabled={chat.activity === 'stopping'}
              onPress={chat.stop}
            />
          ) : (
            <RoundButton
              label="Отправить"
              testID="send-message"
              icon={ArrowUp}
              disabled={!chat.canSend}
              onPress={() => chat.send()}
            />
          )}
        </View>
      </View>
    </Place>
  )
})

type ReadOnlyBarProps = ComposerProps & { onTurnOn: () => void }

/** In place of the field while a chat is read without the consent, and over it why the chat does not open. */
export const ReadOnlyBar = observer(function ReadOnlyBar({
  chat: { blocked, turns },
  onTurnOn,
  onSignIn,
}: ReadOnlyBarProps) {
  const colors = useColors()
  const isLarge = useWindowDimensions().fontScale > largeLetters
  return (
    <Place>
      {blocked && turns.length === 0 && (
        <Reason
          icon={blocked === 'offline' ? WifiOff : CircleAlert}
          text={
            blocked === 'signIn'
              ? 'Сессия завершилась. Войдите снова, чтобы открыть чат.'
              : 'Чат откроется, когда появится связь с Ассистентом.'
          }
        >
          {blocked === 'signIn' && <SignIn onPress={onSignIn} />}
        </Reason>
      )}
      <View
        testID="assistant-read-only"
        style={{
          flexDirection: isLarge ? 'column' : 'row',
          alignItems: isLarge ? 'flex-start' : 'center',
          gap: spacing['space-3'],
          paddingVertical: 10,
          paddingLeft: 13,
          paddingRight: 10,
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: 14,
        }}
      >
        <Text
          maxFontSizeMultiplier={largestLetters}
          style={{ ...told, flexShrink: 1, flexGrow: 1, color: colors['muted-foreground'] }}
        >
          Ассистент отключён. Чтобы писать, нужно ваше согласие.
        </Text>
        <Action
          label="Включить…"
          variant="secondary"
          centered={!isLarge}
          testID="turn-assistant-on"
          onPress={onTurnOn}
        />
      </View>
    </Place>
  )
})

/** The end of the chat, over the keyboard or the edge of the screen. */
const Place = ({ children }: PropsWithChildren) => {
  const insets = useSafeAreaInsets()
  const typing = useKeyboardShown()
  return (
    <View
      style={{
        paddingTop: spacing['space-2'],
        paddingBottom: typing ? spacing['space-2'] : bottomRoom(insets.bottom),
        paddingLeft: Math.max(insets.left, spacing['space-3']),
        paddingRight: Math.max(insets.right, spacing['space-3']),
      }}
    >
      {children}
    </View>
  )
}

const SignIn = ({ onPress }: { onPress: () => void }) => (
  <Action
    label="Войти"
    variant="secondary"
    room="narrow"
    centered
    testID="assistant-sign-in"
    onPress={onPress}
  />
)

type RoundButtonProps = {
  label: string
  icon: LucideIcon
  isQuiet?: boolean
  disabled: boolean
  testID: string
  onPress: () => void
}

const RoundButton = ({
  label,
  icon: Icon,
  isQuiet = false,
  disabled,
  testID,
  onPress,
}: RoundButtonProps) => {
  const colors = useColors()
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      testID={testID}
      disabled={disabled}
      onPress={onPress}
      hitSlop={(touchTarget - buttonSize) / 2}
      style={({ pressed }) => ({
        width: buttonSize,
        height: buttonSize,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 12,
        backgroundColor: isQuiet ? colors.secondary : colors.primary,
        opacity: disabled ? 0.5 : pressed ? 0.75 : 1,
      })}
    >
      <Icon
        size={16}
        color={isQuiet ? colors['secondary-foreground'] : colors['primary-foreground']}
      />
    </Press>
  )
}

type ReasonProps = PropsWithChildren<{ icon: LucideIcon; text: string }>

const Reason = ({ icon: Icon, text, children }: ReasonProps) => {
  const colors = useColors()
  const isLarge = useWindowDimensions().fontScale > largeLetters
  const words = (
    <View style={{ flexDirection: 'row', gap: spacing['space-2'], flexGrow: 1, flexShrink: 1 }}>
      <Icon size={15} color={colors['priority-medium']} style={{ marginTop: 1 }} />
      <Text
        maxFontSizeMultiplier={largestLetters}
        style={{
          ...told,
          flex: 1,
          color: colors['muted-foreground'],
        }}
      >
        {text}
      </Text>
    </View>
  )
  return (
    <View
      testID="assistant-blocked"
      style={{
        flexDirection: isLarge ? 'column' : 'row',
        gap: spacing['space-2'],
        paddingHorizontal: spacing['space-1'],
        paddingBottom: 9,
      }}
    >
      {words}
      {children}
    </View>
  )
}
