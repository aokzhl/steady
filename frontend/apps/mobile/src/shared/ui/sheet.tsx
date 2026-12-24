import ArrowLeft from 'lucide-react-native/icons/arrow-left'
import X from 'lucide-react-native/icons/x'
import { useMemo, useRef, type PropsWithChildren, type ReactNode, type RefObject } from 'react'
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type HostInstance,
  type ScrollViewInstance,
} from 'react-native'
import { GestureDetector } from 'react-native-gesture-handler'
import Animated, { useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { RevealContext, useContentReveal } from '@/shared/lib/reveal'
import { IconButton } from './icon-button'
import { NoticeBar, type useNotice } from './notice'
import { SheetContext } from './own-moves'
import { useSheetMotion } from './sheet-motion'
import { backdrop, dimensions, spacing, touchTarget, useColors } from './theme'
import { Window } from './window'

type SheetProps = PropsWithChildren<{
  title: string
  /**
   * Closes the sheet, unless it has to stay, as over input that could not be saved. A promise tells when
   * that is known: a sheet the finger let go of comes back then.
   */
  onClose: () => unknown
  onBack?: () => void
  /** Keeps a page as high as its content, such as a short form. */
  fit?: boolean
  /**
   * Only the content, as a row that stands on the keyboard, while it is true: the header waits behind it. A
   * sheet that is never a row has none of it.
   */
  bar?: boolean
  /** The sheet opens with one of its fields ready to type in, so it comes with the keyboard. */
  typesFirst?: boolean
  /** What ends the header instead of ×; the sheet then closes with an action of its footer. */
  action?: ReactNode
  /** The scroll of the content, to bring a part of it into view. */
  scroller?: RefObject<ScrollViewInstance | null>
  /** A row of actions fixed under the content. */
  footer?: ReactNode
  /** A row that stands on the keyboard in place of the footer while something is typed. */
  keyboardBar?: ReactNode
  /**
   * The notice of the screen, which the sheet shows above its actions while it is open: over the
   * content of a page, and under the content of a `fit` one, which has no room to cover.
   */
  notice?: ReturnType<typeof useNotice>
  testID?: string
}>

/**
 * A sheet from the bottom of the screen over a dimmed backdrop; a tap on the backdrop, the finger that
 * pulls it down or the system back closes it, and it stands on the keyboard. With `onBack` it is a page:
 * its header starts with «←» and it fills the screen under the status bar, unless `fit` keeps it as high
 * as its content. Otherwise its header ends with ×, or with `action` in its place.
 */
export function Sheet(props: SheetProps) {
  return (
    <Window onRequestClose={props.onClose}>
      <OpenSheet {...props} />
    </Window>
  )
}

/** How far the panel goes on under its content: behind the keyboard, its round corners and the footer. */
const under = 1200
/** More than a footer of one line is high, and less than a row under its round corners. */
const footerRoom = 80

function OpenSheet({
  title,
  onClose,
  onBack,
  fit = false,
  bar,
  typesFirst = false,
  action,
  scroller,
  footer,
  keyboardBar,
  notice,
  testID,
  children,
}: SheetProps) {
  const isBar = bar === true
  /** The sheet began as a row, so its header comes out from behind the content. */
  const wasBar = bar !== undefined
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const ownScroller = useRef<ScrollViewInstance>(null)
  const content = scroller ?? ownScroller
  const panel = useRef<HostInstance>(null)
  const header = useRef<HostInstance>(null)
  const scrolled = useSharedValue(0)
  const page = onBack !== undefined
  const fill = page && !fit
  // A header that only names the sheet is drawn as the one of a page.
  const lined = page || action === null
  const topGap = insets.top + (fill ? spacing['space-3'] : spacing['space-6'])
  const motion = useSheetMotion({
    panel,
    header,
    topGap,
    typesFirst,
    bar: isBar,
    scrolled,
    onClose,
  })
  const { viewport, reveal } = useContentReveal(content, {
    scrolled,
    covered: motion.covered,
  })
  const scrolling = useAnimatedScrollHandler((event) => {
    scrolled.set(event.contentOffset.y)
  })
  const { ownMoves } = motion
  const context = useMemo(
    () => ({ viewport, scrolled, area: ownMoves }),
    [viewport, scrolled, ownMoves],
  )
  const surface = {
    borderTopLeftRadius: dimensions['dialog-radius'],
    borderTopRightRadius: dimensions['dialog-radius'],
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: colors['shell-edge'],
    backgroundColor: colors.card,
  }
  return (
    <>
      <Animated.View
        style={[StyleSheet.absoluteFill, { backgroundColor: backdrop }, motion.dimmed]}
      >
        <Pressable
          // Screen readers close the sheet with its own ← or ×, so the backdrop stays silent.
          accessible={false}
          importantForAccessibility="no"
          testID="sheet-backdrop"
          onPress={() => void onClose()}
          style={{ flex: 1 }}
        />
      </Animated.View>
      <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, motion.visible]}>
        <Animated.View
          ref={panel}
          nativeID={motion.still}
          testID={testID}
          pointerEvents="box-none"
          accessibilityViewIsModal
          {...(isBar ? { accessibilityLabel: title } : {})}
          // VoiceOver reaches only the panel, so its escape gesture closes the sheet.
          onAccessibilityEscape={() => void onClose()}
          onLayout={motion.onLayout}
          style={[
            {
              position: 'absolute',
              top: topGap,
              left: 0,
              right: 0,
              // While the keyboard covers its end, the panel does not get higher with the room for that.
              height: fill ? motion.room : motion.overflow > 0 ? motion.laidOut : undefined,
              maxHeight: motion.room,
            },
            // The header and the content of a row are each a surface of its own.
            !wasBar && surface,
            motion.place,
          ]}
        >
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: '100%',
              // Also where the footer of a row has left its place, which has no surface of the panel.
              marginTop: wasBar ? -footerRoom : 0,
              left: wasBar ? 0 : -1,
              right: wasBar ? 0 : -1,
              height: under,
              backgroundColor: colors.card,
            }}
          />
          <GestureDetector gesture={motion.byHeader}>
            <Animated.View
              ref={header}
              collapsable={false}
              pointerEvents={isBar ? 'none' : 'auto'}
              accessibilityElementsHidden={isBar}
              importantForAccessibility={isBar ? 'no-hide-descendants' : 'auto'}
              onLayout={motion.onHeaderLayout}
              style={[wasBar && surface, motion.headerPlace]}
            >
              {wasBar && (
                <View
                  // Behind the round corners of the content.
                  style={{
                    position: 'absolute',
                    top: '100%',
                    left: -1,
                    right: -1,
                    height: dimensions['dialog-radius'],
                    backgroundColor: colors.card,
                  }}
                />
              )}
              <Grabber />
              <View
                style={{
                  // As high without a button at its end as with one.
                  minHeight: touchTarget,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: spacing['space-2'],
                  paddingLeft: page ? spacing['space-2'] : spacing['space-5'],
                  paddingRight: page ? spacing['space-4'] : spacing['space-2'],
                  paddingBottom: lined ? spacing['space-2'] : 0,
                  borderBottomWidth: lined ? 1 : 0,
                  borderBottomColor: colors.border,
                }}
              >
                {page && <IconButton label="Назад" icon={ArrowLeft} onPress={onBack} />}
                <Text
                  accessibilityRole="header"
                  style={{
                    flex: 1,
                    color: colors.foreground,
                    fontSize: lined ? 16 : 15,
                    fontWeight: '700',
                    letterSpacing: -0.3,
                  }}
                >
                  {title}
                </Text>
                {!page &&
                  (action === undefined ? (
                    <IconButton label="Закрыть" icon={X} subtle onPress={() => void onClose()} />
                  ) : (
                    action
                  ))}
              </View>
            </Animated.View>
          </GestureDetector>
          <GestureDetector gesture={motion.byContent}>
            <View
              collapsable={false}
              style={[
                {
                  flexGrow: 1,
                  flexShrink: 1,
                  // Android takes the focus from a field in a view without a height, so a keyboard that
                  // leaves the sheet no room must not close it up.
                  minHeight: touchTarget + spacing['space-2'],
                },
                wasBar && surface,
                wasBar && !isBar && { borderColor: colors.card },
              ]}
            >
              <View
                ref={viewport}
                collapsable={false}
                style={{
                  flexGrow: fill ? 1 : 0,
                  flexShrink: 1,
                  // The content behind the footer and the keyboard scrolls out from there once both are
                  // still; until then it stays drawn there, for the footer moves over it.
                  marginBottom: motion.shorter,
                }}
              >
                <GestureDetector gesture={motion.scroll}>
                  <Animated.ScrollView
                    ref={content}
                    onScroll={scrolling}
                    scrollEventThrottle={16}
                    alwaysBounceVertical={false}
                    keyboardShouldPersistTaps="handled"
                    style={fill ? { flex: 1 } : { flexGrow: 0 }}
                    contentContainerStyle={{
                      // What is in a row stays in its place in the sheet.
                      paddingHorizontal: spacing[wasBar ? 'space-4' : 'space-5'],
                      paddingTop: spacing[page && !wasBar ? 'space-5' : 'space-3'],
                      paddingBottom:
                        spacing[page && !isBar ? 'space-5' : 'space-3'] + motion.longer,
                      gap: isBar ? spacing['space-2'] : spacing['space-4'],
                    }}
                  >
                    <SheetContext value={context}>
                      <RevealContext value={reveal}>{children}</RevealContext>
                    </SheetContext>
                  </Animated.ScrollView>
                </GestureDetector>
              </View>
            </View>
          </GestureDetector>
          <Animated.View style={[{ backgroundColor: colors.card }, motion.footerPlace]}>
            <View
              pointerEvents="none"
              // Nothing of the content shows between the footer and a keyboard that moves.
              style={{
                position: 'absolute',
                top: '100%',
                left: 0,
                right: 0,
                height: under,
                backgroundColor: colors.card,
              }}
            />
            {notice && (
              <View
                pointerEvents="box-none"
                style={[
                  { alignItems: 'flex-start' },
                  fill
                    ? {
                        position: 'absolute',
                        left: spacing['space-4'],
                        right: spacing['space-4'],
                        bottom: '100%',
                        paddingBottom: spacing['space-3'],
                      }
                    : notice.text !== null && {
                        paddingHorizontal: spacing['space-4'],
                        paddingBottom: spacing['space-3'],
                      },
                ]}
              >
                <NoticeBar notice={notice} sheet />
              </View>
            )}
            {keyboardBar || footer ? (
              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: spacing['space-2'],
                  paddingHorizontal: spacing['space-4'],
                  paddingVertical: spacing[keyboardBar ? 'space-1' : 'space-2'],
                  borderTopWidth: 1,
                  borderTopColor: colors.border,
                }}
              >
                {keyboardBar || footer}
              </View>
            ) : null}
          </Animated.View>
        </Animated.View>
      </Animated.View>
    </>
  )
}

/** The mark of a sheet that the finger can pull. */
function Grabber() {
  const colors = useColors()
  return (
    <View style={{ height: 14, alignItems: 'center', justifyContent: 'flex-end' }}>
      <View
        style={{
          width: 38,
          height: 5,
          borderRadius: 3,
          backgroundColor: colors['control-outline'] + '80',
        }}
      />
    </View>
  )
}
