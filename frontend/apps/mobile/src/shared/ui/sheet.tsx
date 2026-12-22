import ArrowLeft from 'lucide-react-native/icons/arrow-left'
import X from 'lucide-react-native/icons/x'
import type { PropsWithChildren, ReactNode } from 'react'
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { IconButton } from './icon-button'
import { NoticeBar, type useNotice } from './notice'
import { backdrop, dimensions, spacing, useColors } from './theme'

/**
 * A sheet from the bottom of the screen over a dimmed backdrop; a tap on the backdrop or the
 * system back closes it, and it rises above the keyboard. With `onBack` it is a page: its header
 * starts with «←» and it fills the screen under the status bar, unless `fit` keeps it as high as
 * its content. Otherwise its header ends with ×.
 */
export function Sheet({
  title,
  onClose,
  onBack,
  fit = false,
  footer,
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
  /** A row of actions fixed under the content. */
  footer?: ReactNode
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
  const page = onBack !== undefined
  const fill = page && !fit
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
            paddingBottom: insets.bottom,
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
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing['space-2'],
              paddingLeft: page ? spacing['space-2'] : spacing['space-5'],
              paddingRight: page ? spacing['space-4'] : spacing['space-2'],
              paddingTop: spacing['space-2'],
              paddingBottom: page ? spacing['space-2'] : 0,
              borderBottomWidth: page ? 1 : 0,
              borderBottomColor: colors.border,
            }}
          >
            {page && <IconButton label="Назад" icon={ArrowLeft} onPress={onBack} />}
            <Text
              accessibilityRole="header"
              style={{
                flex: 1,
                color: colors.foreground,
                fontSize: page ? 16 : 15,
                fontWeight: '700',
                letterSpacing: -0.3,
              }}
            >
              {title}
            </Text>
            {!page && <IconButton label="Закрыть" icon={X} subtle onPress={onClose} />}
          </View>
          <View style={fill ? { flex: 1 } : { flexShrink: 1 }}>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              style={fill ? { flex: 1 } : { flexGrow: 0 }}
              contentContainerStyle={{
                paddingHorizontal: spacing['space-5'],
                paddingVertical: page ? spacing['space-5'] : spacing['space-3'],
                gap: spacing['space-4'],
              }}
            >
              {children}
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
          {footer ? (
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: spacing['space-2'],
                paddingHorizontal: spacing['space-4'],
                paddingVertical: spacing['space-2'],
                borderTopWidth: 1,
                borderTopColor: colors.border,
              }}
            >
              {footer}
            </View>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}
