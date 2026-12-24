import {
  createContext,
  use,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type PropsWithChildren,
  type ReactNode,
} from 'react'
import { Keyboard, Platform, ScrollView, Text, View, type ScrollViewInstance } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { RevealContext, useContentReveal, type Reveal } from '@/shared/lib/reveal'
import { floatingSize, screenTitle, spacing, typography, useColors } from './theme'
import { useNoWindows } from './window'

type ScreenScroll = {
  toStart: () => void
  toEnd: () => void
  /** Brings a part of the content clear of what stands over its end. */
  reveal: Reveal
}

const ScreenScrollContext = createContext<ScreenScroll>({ toStart() {}, toEnd() {}, reveal() {} })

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

/**
 * The top bar of a screen and `nav` at its bottom around what changes between them, one
 * `ScreenContent` at a time.
 */
export function ScreenFrame({
  bar,
  nav,
  children,
}: PropsWithChildren<{ bar: ReactNode; nav?: ReactNode }>) {
  const colors = useColors()
  return (
    <View style={{ flex: 1, backgroundColor: colors.workspace }}>
      {bar}
      {children}
      {nav}
    </View>
  )
}

/**
 * The scrolled content of a screen; the keyboard shortens it. `floating` stays over the content in the bottom right corner, which scrolls clear of it,
 * and `notice` beside it. `covered` is how high the frame's `nav` stands over the bottom of it all.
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
    }),
    [reveal],
  )
  return (
    <>
      <KeyboardAvoidingView
        behavior="padding"
        // Under a sheet the content stays as it was: the keyboard is not its own.
        enabled={uncovered}
        style={{ flex: 1 }}
      >
        <View ref={viewport} collapsable={false} style={{ flex: 1 }}>
          <ScrollView
            ref={content}
            onScroll={onScroll}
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
      {notice ? (
        <View
          pointerEvents="box-none"
          style={{
            position: 'absolute',
            left: Math.max(insets.left, spacing['space-4']),
            // «＋» stays free, however large the text is.
            right: corner.right + floatingSize + spacing['space-1'],
            bottom: corner.bottom,
            alignItems: 'flex-start',
          }}
        >
          {notice}
        </View>
      ) : null}
      {floating ? <View style={[{ position: 'absolute' }, corner]}>{floating}</View> : null}
    </>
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
