import { createContext, use, useMemo, useRef, type PropsWithChildren, type ReactNode } from 'react'
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  View,
  type ScrollViewInstance,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { RevealContext, useContentReveal } from '@/shared/lib/reveal'
import { floatingSize, screenTitle, spacing, typography, useColors } from './theme'

type ScreenScroll = { toStart: () => void; toEnd: () => void }

const ScreenScrollContext = createContext<ScreenScroll>({ toStart() {}, toEnd() {} })

/** Scrolls the content of the screen around: to its start at once, or smoothly to its end. */
export const useScreenScroll = () => use(ScreenScrollContext)

/**
 * A screen under its own top bar. The bar stays in place while the content scrolls; the
 * keyboard shortens the content on iOS, and Android resizes the window for it. `floating` stays
 * over the content in the bottom right corner, which scrolls clear of it, and `notice` beside it.
 */
export function Screen({
  bar,
  floating,
  notice,
  children,
}: PropsWithChildren<{ bar: ReactNode; floating?: ReactNode; notice?: ReactNode }>) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const content = useRef<ScrollViewInstance>(null)
  const { viewport, reveal, onScroll } = useContentReveal(content)
  const corner = {
    right: Math.max(insets.right, spacing['space-5']),
    bottom: insets.bottom + spacing['space-4'],
  }
  const scroll = useMemo(
    () => ({
      toStart: () => content.current?.scrollTo({ y: 0, animated: false }),
      toEnd() {
        const scrollToEnd = () => content.current?.scrollToEnd()
        if (!Keyboard.isVisible()) return scrollToEnd()
        // The content is shorter while the keyboard is open, so its end is elsewhere.
        const hidden = Keyboard.addListener('keyboardDidHide', () => {
          hidden.remove()
          scrollToEnd()
        })
      },
    }),
    [],
  )
  return (
    <View style={{ flex: 1, backgroundColor: colors.workspace }}>
      {bar}
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <View ref={viewport} style={{ flex: 1 }}>
          <ScrollView
            ref={content}
            onScroll={onScroll}
            scrollEventThrottle={32}
            contentInsetAdjustmentBehavior="never"
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              paddingTop: spacing['space-3'],
              paddingBottom:
                insets.bottom +
                spacing['space-6'] +
                (floating ? floatingSize + spacing['space-4'] : 0),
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
    </View>
  )
}

/**
 * The heading of a screen: a caption such as the date above the large title. `mark` stands before
 * the caption, `narrowed` after the title in smaller letters, `field` in place of both while the
 * title is edited, `action` at the end, and the children under it all.
 */
export function ScreenHeading({
  caption,
  mark,
  title,
  narrowed = [],
  field,
  action,
  children,
}: PropsWithChildren<{
  caption?: string
  mark?: ReactNode
  title: string
  /** What narrows the list the title names. */
  narrowed?: readonly string[]
  field?: ReactNode
  action?: ReactNode
}>) {
  const colors = useColors()
  const text = (
    <>
      {caption ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {mark}
          <Text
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
