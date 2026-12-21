import ArrowLeft from 'lucide-react-native/icons/arrow-left'
import type { PropsWithChildren, ReactNode } from 'react'
import { Modal, Pressable, ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { IconButton } from './icon-button'
import { dimensions, spacing, touchTarget, useColors } from './theme'

/**
 * A sheet from the bottom of the screen over a dimmed backdrop. A tap on the backdrop or the
 * system back closes it. With `onBack` its header starts with «←», like a sub-page.
 */
export function Sheet({
  title,
  onClose,
  onBack,
  footer,
  children,
}: PropsWithChildren<{
  title: string
  onClose: () => void
  onBack?: () => void
  /** A row of actions fixed under the content. */
  footer?: ReactNode
}>) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable
          accessibilityLabel="Закрыть"
          accessibilityRole="button"
          onPress={onClose}
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            backgroundColor: colors['shadow-color'] + '99',
          }}
        />
        <View
          accessibilityViewIsModal
          // VoiceOver reaches only the panel, so its escape gesture closes the sheet.
          onAccessibilityEscape={onClose}
          style={{
            maxHeight: '92%',
            marginTop: insets.top + spacing['space-6'],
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
              minHeight: touchTarget + spacing['space-4'],
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing['space-2'],
              paddingHorizontal: onBack ? spacing['space-2'] : spacing['space-5'],
              paddingVertical: spacing['space-2'],
              borderBottomWidth: 1,
              borderBottomColor: colors.border,
            }}
          >
            {onBack && <IconButton label="Назад" icon={ArrowLeft} onPress={onBack} />}
            <Text
              accessibilityRole="header"
              style={{ flex: 1, color: colors.foreground, fontSize: 16, fontWeight: '700' }}
            >
              {title}
            </Text>
          </View>
          <ScrollView
            style={{ flexGrow: 0 }}
            contentContainerStyle={{
              paddingHorizontal: spacing['space-5'],
              paddingVertical: spacing['space-4'],
              gap: spacing['space-4'],
            }}
          >
            {children}
          </ScrollView>
          {footer ? (
            <View
              style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: spacing['space-2'],
                paddingHorizontal: spacing['space-4'],
                paddingVertical: spacing['space-3'],
                borderTopWidth: 1,
                borderTopColor: colors.border,
              }}
            >
              {footer}
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  )
}
