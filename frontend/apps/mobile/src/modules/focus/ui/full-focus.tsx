import type { Session } from '@steady/stores'
import { sessionTitle } from '@steady/task-sync/time-session'
import ChevronDown from 'lucide-react-native/icons/chevron-down'
import { observer } from 'mobx-react-lite'
import { Platform, ScrollView, Text, View } from 'react-native'
import Animated, { useAnimatedStyle } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useComing } from '@/shared/ui/coming'
import { BarIcon } from '@/shared/ui/top-bar'
import { spacing, touchTarget, useColors } from '@/shared/ui/theme'
import { isOfTask } from '../model/open-focus'
import { CycleReset } from './cycle-reset'
import { SessionDial } from './dial'
import { useFocus } from './focus-provider'
import { SessionActions } from './session-actions'
import { TimeAdjustment } from './time-adjustment'
import { Window } from '@/shared/ui/window'

const android = Platform.OS === 'android'

/**
 * «Фокус» over the whole screen: the pomodoro of a task and nothing else. `place` is where it stands, as
 * `openFull` names it: a sheet that is open has one of its own, over which it opens. «Свернуть» and the
 * system back leave the session as it is; with the end of the session it goes by itself.
 */
export const FullFocus = observer(function FullFocus({ place }: { place: string }) {
  const { session, full, closeFull } = useFocus()
  if (!isOfTask(session) || full?.place !== place || full.session !== session.id) return null
  return (
    <Window onRequestClose={closeFull}>
      <OpenFocus session={session} onClose={closeFull} />
    </Window>
  )
})

const OpenFocus = ({ session, onClose }: { session: Session; onClose: () => void }) => {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { pomodoro } = session.data
  const { shown, slides, still } = useComing()
  const place = useAnimatedStyle(() => ({
    opacity: slides ? 1 : shown.get(),
    transform: [{ translateY: slides ? `${(1 - shown.get()) * 100}%` : 0 }],
  }))
  return (
    <Animated.View
      nativeID={still}
      accessibilityViewIsModal
      onAccessibilityEscape={onClose}
      testID="full-focus"
      style={[{ flex: 1, backgroundColor: colors.background }, place]}
    >
      <View
        style={{
          paddingTop: insets.top + spacing['space-2'],
          paddingBottom: spacing['space-2'],
          paddingLeft: Math.max(insets.left, android ? spacing['space-2'] : spacing['space-4']),
          paddingRight: Math.max(insets.right, android ? spacing['space-2'] : spacing['space-4']),
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: android ? colors.card : colors.background,
          borderBottomWidth: android ? 1 : 0,
          borderBottomColor: colors.border,
        }}
      >
        <BarIcon label="Свернуть фокус" icon={ChevronDown} testID="close-focus" onPress={onClose} />
        <Text
          accessibilityRole="header"
          maxFontSizeMultiplier={1.6}
          style={{
            flex: 1,
            marginRight: touchTarget,
            textAlign: 'center',
            color: colors.foreground,
            fontSize: 17,
            fontWeight: '700',
            letterSpacing: -0.4,
          }}
        >
          Фокус
        </Text>
      </View>
      <ScrollView
        alwaysBounceVertical={false}
        contentContainerStyle={{
          flexGrow: 1,
          alignItems: 'center',
          justifyContent: 'center',
          gap: 17,
          paddingTop: spacing['space-4'],
          paddingBottom: insets.bottom + 26,
          paddingLeft: Math.max(insets.left, spacing['space-4']),
          paddingRight: Math.max(insets.right, spacing['space-4']),
        }}
      >
        <Text
          testID="session-title"
          numberOfLines={3}
          maxFontSizeMultiplier={1.8}
          style={{
            maxWidth: '90%',
            textAlign: 'center',
            color: colors.foreground,
            fontSize: 19,
            lineHeight: 28,
            fontWeight: '600',
          }}
        >
          {sessionTitle(session.data)}
        </Text>
        <SessionDial session={session} width={272} />
        <TimeAdjustment session={session} />
        {pomodoro?.stage === 'work' && pomodoro.plan.intervals > 1 && (
          <CycleReset plan={pomodoro.plan} />
        )}
        <SessionActions session={session} />
      </ScrollView>
    </Animated.View>
  )
}
