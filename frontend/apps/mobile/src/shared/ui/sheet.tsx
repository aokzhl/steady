import ArrowLeft from 'lucide-react-native/icons/arrow-left'
import X from 'lucide-react-native/icons/x'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
  type ReactNode,
  type RefObject,
} from 'react'
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
  type HostInstance,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { RevealContext, type Reveal } from '@/shared/lib/reveal'
import { IconButton } from './icon-button'
import { NoticeBar, type useNotice } from './notice'
import { backdrop, dimensions, spacing, touchTarget, useColors } from './theme'

/** Whether the keyboard covers the bottom of the screen, so nothing has to stay clear of it. */
function useKeyboardShown() {
  const [shown, setShown] = useState(() => Keyboard.isVisible())
  useEffect(() => {
    // Android has no events before the keyboard moves.
    const [show, hide] =
      Platform.OS === 'ios'
        ? (['keyboardWillShow', 'keyboardWillHide'] as const)
        : (['keyboardDidShow', 'keyboardDidHide'] as const)
    const listeners = [
      Keyboard.addListener(show, () => setShown(true)),
      Keyboard.addListener(hide, () => setShown(false)),
    ]
    return () => listeners.forEach((listener) => listener.remove())
  }, [])
  return shown
}

/** Scrolls the content so that a part of it stands clear of the edges; see `useReveal`. */
function useContentReveal(content: RefObject<ScrollViewInstance | null>) {
  const viewport = useRef<HostInstance>(null)
  const offset = useRef(0)
  const reveal = useCallback<Reveal>(
    (part) =>
      part.current?.measureInWindow((_x, y, _width, height) =>
        viewport.current?.measureInWindow((_left, top, _across, room) => {
          const margin = spacing['space-3']
          const below = y + height + margin - (top + room)
          const above = top + margin - y
          if (below <= 0 && above <= 0) return
          const next = offset.current + (below > 0 ? below : -above)
          content.current?.scrollTo({ y: Math.max(0, next), animated: true })
        }),
      ),
    [content],
  )
  return {
    viewport,
    reveal,
    onScroll({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) {
      offset.current = nativeEvent.contentOffset.y
    },
  }
}

/**
 * A sheet from the bottom of the screen over a dimmed backdrop; a tap on the backdrop or the
 * system back closes it, and it rises above the keyboard. With `onBack` it is a page: its header
 * starts with «←» and it fills the screen under the status bar, unless `fit` keeps it as high as
 * its content. Otherwise its header ends with ×, or with `action` in its place.
 */
export function Sheet({
  title,
  onClose,
  onBack,
  fit = false,
  action,
  scroller,
  footer,
  keyboardBar,
  notice,
  testID,
  onShow,
  children,
}: PropsWithChildren<{
  title: string
  onClose: () => void
  onBack?: () => void
  /** Keeps a page as high as its content, such as a short form. */
  fit?: boolean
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
  /** The sheet is on screen. */
  onShow?: () => void
}>) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const keyboardShown = useKeyboardShown()
  const ownScroller = useRef<ScrollViewInstance>(null)
  const content = scroller ?? ownScroller
  const { viewport, reveal, onScroll } = useContentReveal(content)
  const page = onBack !== undefined
  const fill = page && !fit
  // A header that only names the sheet is drawn as the one of a page.
  const lined = page || action === null
  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
      onShow={onShow}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1, justifyContent: 'flex-end' }}
      >
        <Pressable
          // Screen readers close the sheet with its own ← or ×, so the backdrop stays silent.
          accessible={false}
          importantForAccessibility="no"
          onPress={onClose}
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            backgroundColor: backdrop,
          }}
        />
        <View
          testID={testID}
          accessibilityViewIsModal
          // VoiceOver reaches only the panel, so its escape gesture closes the sheet.
          onAccessibilityEscape={onClose}
          style={{
            flex: fill ? 1 : 0,
            maxHeight: fill ? undefined : '92%',
            marginTop: insets.top + (fill ? spacing['space-3'] : spacing['space-6']),
            paddingBottom: keyboardBar && keyboardShown ? 0 : insets.bottom,
            borderTopLeftRadius: dimensions['dialog-radius'],
            borderTopRightRadius: dimensions['dialog-radius'],
            borderWidth: 1,
            borderBottomWidth: 0,
            borderColor: colors['shell-edge'],
            backgroundColor: colors.card,
          }}
        >
          <View
            style={{
              // As high without a button at its end as with one.
              minHeight: touchTarget + spacing['space-2'],
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing['space-2'],
              paddingLeft: page ? spacing['space-2'] : spacing['space-5'],
              paddingRight: page ? spacing['space-4'] : spacing['space-2'],
              paddingTop: spacing['space-2'],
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
                <IconButton label="Закрыть" icon={X} subtle onPress={onClose} />
              ) : (
                action
              ))}
          </View>
          <View ref={viewport} style={fill ? { flex: 1 } : { flexShrink: 1 }}>
            <ScrollView
              ref={content}
              onScroll={onScroll}
              scrollEventThrottle={32}
              keyboardShouldPersistTaps="handled"
              style={fill ? { flex: 1 } : { flexGrow: 0 }}
              contentContainerStyle={{
                paddingHorizontal: spacing['space-5'],
                paddingVertical: page ? spacing['space-5'] : spacing['space-3'],
                gap: spacing['space-4'],
              }}
            >
              <RevealContext value={reveal}>{children}</RevealContext>
            </ScrollView>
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
                        bottom: spacing['space-3'],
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
          </View>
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
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}
