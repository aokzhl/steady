import {
  createContext,
  use,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
  type ReactNode,
} from 'react'
import { Keyboard, Platform, ScrollView, Text, View, type ScrollViewInstance } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { RevealContext, useContentReveal, type Reveal } from '@/shared/lib/reveal'
import { floatingSize, leastScroll, screenTitle, spacing, typography, useColors } from './theme'
import { useNoWindows } from './window'

type ScreenScroll = {
  toStart: () => void
  toEnd: () => void
  /** Brings a part of the content clear of what stands over its end. */
  reveal: Reveal
  /**
   * Calls `listener` whenever the end of the content is near, as the user scrolls and as the content
   * changes its height, until the returned stop is called.
   */
  onNearEnd: (listener: () => void) => () => void
}

const ScreenScrollContext = createContext<ScreenScroll>({
  toStart() {},
  toEnd() {},
  reveal() {},
  onNearEnd: () => () => {},
})

/** How far from its end the content is near it, in points: what is read there comes before the user does. */
const nearEnd = 800

/** Tells its listeners that the end of a scrolled content is near, by how high it and its view are. */
function createNearEnd() {
  const listeners = new Set<() => void>()
  let height = { content: 0, view: 0 }
  function check(scrolled: number) {
    // A hidden content has no height.
    if (height.content === 0 || height.view === 0) return
    if (height.content - height.view - scrolled < nearEnd) listeners.forEach((tell) => tell())
  }
  return {
    listen(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    check,
    resize(change: Partial<typeof height>, scrolled: number) {
      height = { ...height, ...change }
      check(scrolled)
    },
  }
}

/** Scrolls the content of the screen around: to its start at once, or smoothly to its end. */
export const useScreenScroll = () => use(ScreenScrollContext)

/** A screen under its own top bar, which stays in place while the content scrolls. */
export function Screen({ bar, children }: PropsWithChildren<{ bar: ReactNode }>) {
  return (
    <ScreenFrame bar={bar}>
      <ScreenContent>{children}</ScreenContent>
    </ScreenFrame>
  )
}

/** The top bar of a screen over what changes under it, one `ScreenContent` at a time. */
export function ScreenFrame({ bar, children }: PropsWithChildren<{ bar: ReactNode }>) {
  const colors = useColors()
  return (
    <View style={{ flex: 1, backgroundColor: colors.workspace }}>
      {bar}
      {children}
    </View>
  )
}

/**
 * The scrolled content of a screen; the keyboard shortens it. `floating` stays over the content in the bottom right corner, which scrolls clear of it,
 * and `notice` beside it. `covered` is how high the bar of the places stands over the bottom of it all.
 * Inside a hidden `Activity` it keeps its place for when it is shown again.
 */
export function ScreenContent({
  covered,
  floating,
  notice,
  children,
}: PropsWithChildren<{ covered?: number; floating?: ReactNode; notice?: ReactNode }>) {
  const insets = useSafeAreaInsets()
  const uncovered = useNoWindows()
  const content = useRef<ScrollViewInstance>(null)
  const under = covered ?? insets.bottom
  const cornerBottom = under + spacing['space-4']
  const end = under + (floating ? floatingSize + spacing['space-4'] : 0)
  const { viewport, reveal, onScroll, offset } = useContentReveal(content, { covered: end })
  const [ending] = useState(createNearEnd)
  const corner = {
    right: Math.max(insets.right, spacing['space-5']),
    bottom: cornerBottom,
  }
  /** A hidden scroll view has no height and loses its place, so the place is given back. */
  const left = useRef(0)
  useLayoutEffect(
    () => () => {
      left.current = offset.current
    },
    [offset],
  )
  useEffect(() => {
    if (left.current === 0) return
    // The content has its height back only after it was drawn.
    const frame = requestAnimationFrame(() =>
      content.current?.scrollTo({ y: left.current, animated: false }),
    )
    return () => cancelAnimationFrame(frame)
  }, [])
  const scroll = useMemo(
    () => ({
      toStart() {
        left.current = 0
        content.current?.scrollTo({ y: 0, animated: false })
      },
      toEnd() {
        const scrollToEnd = () => content.current?.scrollToEnd()
        if (!Keyboard.isVisible()) return scrollToEnd()
        // The content is shorter while the keyboard is open, so its end is elsewhere.
        const hidden = Keyboard.addListener('keyboardDidHide', () => {
          hidden.remove()
          scrollToEnd()
        })
      },
      reveal,
      onNearEnd: ending.listen,
    }),
    [reveal, ending],
  )
  return (
    <>
      <KeyboardAvoidingView
        behavior="padding"
        // Under a sheet the content stays as it was: the keyboard is not its own.
        enabled={uncovered}
        style={{ flex: 1 }}
      >
        <View ref={viewport} collapsable={false} style={{ flex: 1, minHeight: leastScroll }}>
          <ScrollView
            ref={content}
            testID="screen-content"
            onScroll={(event) => {
              onScroll(event)
              ending.check(offset.current)
            }}
            onLayout={({ nativeEvent }) =>
              ending.resize({ view: nativeEvent.layout.height }, offset.current)
            }
            onContentSizeChange={(_width, height) =>
              ending.resize({ content: height }, offset.current)
            }
            scrollEventThrottle={32}
            contentInsetAdjustmentBehavior="never"
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              paddingTop: spacing['space-3'],
              paddingBottom: end + spacing['space-6'],
              paddingLeft: Math.max(insets.left, spacing['space-4']),
              paddingRight: Math.max(insets.right, spacing['space-4']),
              gap: spacing['space-4'],
            }}
          >
            <ScreenScrollContext value={scroll}>
              <RevealContext value={reveal}>{children}</RevealContext>
            </ScreenScrollContext>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
      {notice ? <ScreenCorner covered={under}>{notice}</ScreenCorner> : null}
      {floating ? <View style={[{ position: 'absolute' }, corner]}>{floating}</View> : null}
    </>
  )
}

/** The bottom left of a screen, where its notices come, over a bar `covered` high. */
export const ScreenCorner = ({ covered, children }: PropsWithChildren<{ covered: number }>) => {
  const insets = useSafeAreaInsets()
  return (
    <View
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        left: Math.max(insets.left, spacing['space-4']),
        // «＋» stays free, however large the text is.
        right: Math.max(insets.right, spacing['space-5']) + floatingSize + spacing['space-1'],
        bottom: covered + spacing['space-4'],
        alignItems: 'flex-start',
      }}
    >
      {children}
    </View>
  )
}

/**
 * The heading of a screen: a caption such as the date above the large title. `mark` stands before
 * the caption, `narrowed` after the title in smaller letters, `field` in place of both while the
 * title is edited, `details` under it, `action` at the end, and the children under it all. `centred` puts the text in the
 * middle.
 */
export function ScreenHeading({
  caption,
  mark,
  title,
  narrowed = [],
  field,
  details,
  action,
  centred = false,
  children,
}: PropsWithChildren<{
  caption?: string
  centred?: boolean
  mark?: ReactNode
  title: string
  /** What narrows the list the title names. */
  narrowed?: readonly string[]
  field?: ReactNode
  details?: ReactNode
  action?: ReactNode
}>) {
  const colors = useColors()
  const text = (
    <>
      {caption ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {mark}
          <Text
            maxFontSizeMultiplier={2.4}
            style={{
              flexShrink: 1,
              color: colors['muted-foreground'],
              fontSize: typography.label.size - 1,
              lineHeight: typography.label.lineHeight - 1,
              fontWeight: '500',
            }}
          >
            {caption}
          </Text>
        </View>
      ) : null}
      {field ? (
        <View style={{ marginTop: spacing['space-1'] }}>{field}</View>
      ) : (
        <Text
          accessibilityRole="header"
          maxFontSizeMultiplier={1.5}
          style={{
            marginTop: spacing['space-1'],
            textAlign: centred ? 'center' : 'auto',
            color: colors.foreground,
            fontSize: screenTitle.size,
            lineHeight: screenTitle.lineHeight,
            // The mockups draw Android's title a little lighter and less tight than iPhone's.
            fontWeight: Platform.OS === 'ios' ? '700' : '600',
            letterSpacing: screenTitle.size * (Platform.OS === 'ios' ? -0.055 : -0.04),
          }}
        >
          {title}
          {narrowed.length > 0 && (
            <Text
              style={{
                color: colors['muted-foreground'],
                fontSize: screenTitle.size * 0.6,
                fontWeight: '600',
                letterSpacing: screenTitle.size * -0.018,
              }}
            >
              {['', ...narrowed].join(' · ')}
            </Text>
          )}
        </Text>
      )}
      {details}
    </>
  )
  return (
    <View
      style={{
        gap: spacing['space-2'],
        paddingHorizontal: spacing['space-1'],
        paddingBottom: spacing['space-1'],
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: spacing['space-3'] }}>
        <View style={{ flex: 1 }}>{text}</View>
        {action}
      </View>
      {children}
    </View>
  )
}
