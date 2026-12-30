import {
  doingWords,
  examples,
  interruptedWords,
  type AssistantChat,
  type Turn,
} from '@steady/stores/assistant'
import CircleAlert from 'lucide-react-native/icons/circle-alert'
import Sparkles from 'lucide-react-native/icons/sparkles'
import { observer } from 'mobx-react-lite'
import { useCallback, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import {
  Platform,
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
  type HostInstance,
  type ScrollViewInstance,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { RevealContext, useContentReveal, type Reveal } from '@/shared/lib/reveal'
import { Action } from '@/shared/ui/action'
import { spacing, touchTarget, useColors } from '@/shared/ui/theme'
import { Answer } from './answer'
import { chatMargin, heading, largeLetters, largestHeading, said, told } from './chat-text'

/** How far from the end, in points, the user still counts as reading it. */
const nearEnd = 48

/**
 * The messages of the chat. It follows what is written, also as the keyboard comes, unless the user has scrolled
 * up to read: then nothing moves what they read. A field in a card stays in view while it is typed in.
 */
export const Talk = observer(function Talk({ chat }: { chat: AssistantChat }) {
  const { turns, isEmpty, blocked } = chat
  const insets = useSafeAreaInsets()
  const region = useRef<ScrollViewInstance>(null)
  const follows = useRef(true)
  /**
   * Whether the finger scrolls, and whether its throw goes on, which may end after the next touch has begun: only
   * then the scroll tells of the user.
   */
  const isHeld = useRef(false)
  const glides = useRef(false)
  // The keyboard moves the talk itself.
  const { viewport, reveal, onScroll } = useContentReveal(region, { animated: false })
  /** The field that was focused last; empty once the focus has left it. */
  const typedIn = useRef<RefObject<HostInstance | null> | null>(null)
  const revealField = useCallback<Reveal>(
    (field) => {
      typedIn.current = field
      reveal(field)
    },
    [reveal],
  )
  const toEnd = () => {
    // What an empty chat says is read from its beginning.
    if (turns.length > 0 && follows.current && !isHeld.current && !glides.current)
      region.current?.scrollToEnd({ animated: false })
  }
  const followEnd = () => {
    if (typedIn.current?.current) return reveal(typedIn.current)
    toEnd()
    // Android scrolls before the content is as high as it has told, so a card that has come would stay below.
    if (Platform.OS === 'android') requestAnimationFrame(toEnd)
  }
  const asked = turns.at(-1)?.asked.id
  useLayoutEffect(() => {
    // One's own message is always seen, and another chat opens at its end.
    follows.current = true
  }, [chat, asked])
  const doing = doingWords(chat)
  const isOpening = !isEmpty && turns.length === 0 && blocked === null
  return (
    <View ref={viewport} collapsable={false} style={{ flex: 1 }}>
      <ScrollView
        ref={region}
        testID="assistant-talk"
        accessibilityLabel="Разговор"
        style={{ flex: 1 }}
        contentInsetAdjustmentBehavior="never"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        scrollEventThrottle={16}
        onLayout={followEnd}
        onContentSizeChange={followEnd}
        onScrollBeginDrag={() => {
          isHeld.current = true
        }}
        onScrollEndDrag={({ nativeEvent: { velocity } }) => {
          isHeld.current = false
          // Thrown, it goes on by itself, and tells of its end.
          if (Math.abs(velocity?.y ?? 0) < 0.1) followEnd()
        }}
        onMomentumScrollBegin={() => {
          glides.current = true
        }}
        onMomentumScrollEnd={() => {
          // On iOS `followEnd` ends so too: to answer that would never stop, and no tap would reach a card.
          if (!glides.current) return
          glides.current = false
          followEnd()
        }}
        // A tap on the status bar.
        onScrollToTop={() => {
          follows.current = false
        }}
        onScroll={(event) => {
          onScroll(event)
          const { contentSize, contentOffset, layoutMeasurement } = event.nativeEvent
          // The keyboard and the words that come scroll it too, and tell nothing of the user.
          if (!isHeld.current && !glides.current) return
          follows.current =
            contentSize.height - contentOffset.y - layoutMeasurement.height < nearEnd
        }}
        contentContainerStyle={{
          gap: spacing['space-6'],
          paddingTop: 18,
          paddingBottom: spacing['space-3'],
          paddingLeft: Math.max(insets.left, chatMargin),
          paddingRight: Math.max(insets.right, chatMargin),
        }}
      >
        <RevealContext value={revealField}>
          {isEmpty && <Hello isReady={chat.isReady} onAsk={chat.send} />}
          {turns.map((turn, index) => (
            <TurnView
              key={turn.asked.id}
              {...turn}
              chat={chat}
              isLast={index === turns.length - 1}
            />
          ))}
          {(doing || isOpening) && <Working words={doing ?? 'Открываю разговор…'} />}
        </RevealContext>
      </ScrollView>
    </View>
  )
})

/** What the Assistant does now. */
export const Working = ({ words }: { words: string }) => {
  const colors = useColors()
  return (
    <View
      accessible
      accessibilityLabel={words}
      testID="assistant-working"
      style={{ flexDirection: 'row', alignItems: 'center', gap: spacing['space-2'] }}
    >
      <Sparkles size={15} color={colors.primary} />
      <Text style={{ ...told, flexShrink: 1, color: colors['muted-foreground'] }}>{words}</Text>
    </View>
  )
}

/** What an empty chat says, with a few things to ask. */
const Hello = ({ isReady, onAsk }: { isReady: boolean; onAsk: (text: string) => void }) => {
  const colors = useColors()
  return (
    <View style={{ paddingTop: spacing['space-2'], gap: 6 }}>
      <Text
        accessibilityRole="header"
        maxFontSizeMultiplier={largestHeading}
        style={heading(colors.foreground)}
      >
        Чем помочь?
      </Text>
      <Text style={{ ...told, color: colors['muted-foreground'] }}>
        Найду, посчитаю и подготовлю изменения. Применяете их вы.
      </Text>
      <View style={{ marginTop: 14, borderTopWidth: 1, borderTopColor: colors.border }}>
        {examples.map((example) => (
          <Pressable
            key={example}
            accessibilityRole="button"
            accessibilityState={{ disabled: !isReady }}
            disabled={!isReady}
            onPress={() => onAsk(example)}
            style={({ pressed }) => ({
              minHeight: touchTarget,
              justifyContent: 'center',
              paddingVertical: 11,
              paddingHorizontal: 2,
              borderBottomWidth: 1,
              borderBottomColor: colors.border,
              backgroundColor: pressed ? colors.accent : 'transparent',
            })}
          >
            <Text style={{ ...said, color: colors.foreground, opacity: isReady ? 1 : 0.5 }}>
              {example}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  )
}

type TurnViewProps = Turn & { chat: AssistantChat; isLast: boolean }

/** A message with the answer to it. Only the turn that is written now is drawn with each word. */
const TurnView = observer(function TurnView({
  asked,
  answer,
  ending,
  isApplied,
  chat,
  isLast,
}: TurnViewProps) {
  const colors = useColors()
  const isLarge = useWindowDimensions().fontScale > largeLetters
  // Only the last turn waits for anything: the others are not drawn again as the chat goes on.
  const retry = isLast && !chat.isReadOnly && (
    <Action
      label="Повторить"
      variant="secondary"
      room="narrow"
      centered={!isLarge}
      disabled={!chat.isReady}
      testID="retry-reply"
      onPress={chat.retry}
    />
  )
  return (
    <View style={{ gap: 10 }}>
      <View
        style={{
          alignSelf: 'flex-end',
          maxWidth: '88%',
          paddingVertical: spacing['space-2'],
          paddingHorizontal: spacing['space-3'],
          borderRadius: 14,
          borderBottomRightRadius: 4,
          backgroundColor: colors.active,
        }}
      >
        <Text style={{ ...said, color: colors.foreground }}>
          {asked.parts.map((part) => (part.type === 'text' ? part.text : '')).join('')}
        </Text>
      </View>
      {answer && <Answer answer={answer} chat={chat} isLast={isLast} />}
      {ending === 'stopped' && <Ending words="Остановлено">{retry}</Ending>}
      {ending === 'interrupted' &&
        (retry ? (
          <Ending isAlert words={interruptedWords(isApplied)}>
            {retry}
          </Ending>
        ) : (
          <Ending words="Ответ оборвался" />
        ))}
    </View>
  )
})

type EndingProps = { words: string; isAlert?: boolean; children?: ReactNode }

/** Why a reply is not whole, with «Повторить». In large letters the button stands under the words. */
const Ending = ({ words, isAlert = false, children }: EndingProps) => {
  const colors = useColors()
  const isLarge = useWindowDimensions().fontScale > largeLetters
  return (
    <View
      accessibilityRole={isAlert ? 'alert' : undefined}
      style={{
        flexDirection: isLarge ? 'column' : 'row',
        alignItems: isLarge ? 'flex-start' : 'center',
        gap: 9,
        ...(isAlert && {
          paddingVertical: 9,
          paddingHorizontal: 11,
          borderRadius: 10,
          backgroundColor: colors.destructive + '21',
        }),
      }}
    >
      {isAlert && <CircleAlert size={15} color={colors.destructive} />}
      <Text
        style={{
          ...told,
          flexGrow: isAlert && !isLarge ? 1 : 0,
          flexShrink: 1,
          color: colors[isAlert ? 'foreground' : 'muted-foreground'],
        }}
      >
        {words}
      </Text>
      {children}
    </View>
  )
}
