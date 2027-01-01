import type { PropsWithChildren, ReactNode } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import Animated, { useAnimatedStyle } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Action } from './action'
import { Alert } from './alert'
import { useComing } from './coming'
import { backdrop, largestValue, spacing, typography, useColors } from './theme'
import { Window } from './window'

/** Larger than this «Ассистенту» would break inside the word. */
const largestHeading = 2.2

type AskDialogProps = PropsWithChildren<{
  title: string
  text: ReactNode
  /** The button that does it, and the one that does not. */
  verb: string
  cancel: string
  isDangerous?: boolean
  /** While what the button does is on its way. Its owner closes the dialog once it is done. */
  isRunning?: boolean
  /** Why it was not done. */
  problem?: string | null
  onConfirm: () => void
  onClose: () => void
}>

/**
 * Asks before something that cannot be taken back. The dialog of the system could not hold a checkbox, nor stay
 * to tell why it was not done.
 */
export const AskDialog = (props: AskDialogProps) => (
  <Window onRequestClose={props.onClose}>
    <OpenDialog {...props} />
  </Window>
)

const OpenDialog = ({
  title,
  text,
  verb,
  cancel,
  isDangerous = true,
  isRunning = false,
  problem = null,
  onConfirm,
  onClose,
  children,
}: AskDialogProps) => {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { shown, still } = useComing({ fades: true })
  const visible = useAnimatedStyle(() => ({ opacity: shown.get() }))
  return (
    <Animated.View style={[StyleSheet.absoluteFill, visible]}>
      <Pressable
        // Screen readers close it with its own button, so the backdrop stays silent.
        accessible={false}
        importantForAccessibility="no"
        onPress={onClose}
        style={[StyleSheet.absoluteFill, { backgroundColor: backdrop }]}
      />
      <View
        pointerEvents="box-none"
        style={{
          flex: 1,
          justifyContent: 'center',
          paddingTop: insets.top + spacing['space-3'],
          paddingBottom: insets.bottom + spacing['space-3'],
          paddingLeft: Math.max(insets.left, spacing['space-3']),
          paddingRight: Math.max(insets.right, spacing['space-3']),
        }}
      >
        <View
          nativeID={still}
          testID="ask-dialog"
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
          style={{
            flexShrink: 1,
            width: '100%',
            maxWidth: 480,
            alignSelf: 'center',
            borderWidth: 1,
            borderColor: colors['shell-edge'],
            borderRadius: 14,
            backgroundColor: colors.background,
          }}
        >
          <ScrollView
            alwaysBounceVertical={false}
            style={{ flexGrow: 0 }}
            contentContainerStyle={{ gap: spacing['space-3'], padding: spacing['space-5'] }}
          >
            <Text
              accessibilityRole="header"
              maxFontSizeMultiplier={largestHeading}
              style={{ color: colors.foreground, fontSize: 16, fontWeight: '600' }}
            >
              {title}
            </Text>
            <Text
              maxFontSizeMultiplier={largestValue}
              style={{
                color: colors['muted-foreground'],
                fontSize: typography.body.size,
                lineHeight: typography.body.lineHeight,
              }}
            >
              {text}
            </Text>
            {children}
            {problem !== null && <Alert>{problem}</Alert>}
          </ScrollView>
          {/* In sight also when large letters scroll the rest. */}
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              justifyContent: 'flex-end',
              gap: spacing['space-2'],
              paddingHorizontal: spacing['space-5'],
              paddingBottom: spacing['space-5'],
            }}
          >
            <Action label={cancel} variant="text" testID="ask-cancel" onPress={onClose} />
            <Action
              label={verb}
              variant={isDangerous ? 'danger' : 'filled'}
              testID="ask-confirm"
              disabled={isRunning}
              onPress={onConfirm}
            />
          </View>
        </View>
      </View>
    </Animated.View>
  )
}
