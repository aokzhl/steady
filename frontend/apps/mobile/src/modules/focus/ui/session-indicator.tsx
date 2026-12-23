import { clockText, sessionTitle } from '@steady/task-sync/time-session'
import { timeToolName } from '@steady/task-sync/time-results'
import ChevronDown from 'lucide-react-native/icons/chevron-down'
import Pause from 'lucide-react-native/icons/pause'
import Play from 'lucide-react-native/icons/play'
import Square from 'lucide-react-native/icons/square'
import Timer from 'lucide-react-native/icons/timer'
import { useRef } from 'react'
import {
  Platform,
  Pressable,
  Text,
  useWindowDimensions,
  View,
  type HostInstance,
} from 'react-native'
import { useMovingRows } from '@/shared/lib/moving-rows'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { useMenuAnchor } from '@/shared/ui/menu'
import { Popover } from '@/shared/ui/popover'
import { spacing, touchTarget, useColors } from '@/shared/ui/theme'
import { useActiveMs, useChangeSession, type ShownSession } from '../model/session'
import { useFocus } from './focus-provider'

const android = Platform.OS === 'android'

/** How high the mockups draw the capsule of iPhone and the chip of Android. */
const height = android ? 44 : 38
/** Up to this size «1000:00» still fits between the buttons of a bar 320 pt wide. */
const maxTextScale = 1.6

/**
 * The session in the top bar: its time, which opens the panel with its commands. It draws itself anew
 * each second, and nothing around it.
 */
export function SessionIndicator({ session }: { session: ShownSession }) {
  const colors = useColors()
  const trigger = useRef<HostInstance>(null)
  const panel = useMenuAnchor(trigger)
  const time = clockText(useActiveMs(session))
  const color = colors[session.running ? 'primary' : 'status-pause']
  const Icon = session.running ? Timer : Pause
  return (
    <>
      <Pressable
        ref={trigger}
        accessibilityRole="button"
        accessibilityLabel={`${timeToolName(session.tool)}, ${time}, ${session.running ? 'идёт' : 'на паузе'}`}
        accessibilityState={{ expanded: panel.open }}
        testID="session-indicator"
        onPress={panel.show}
        hitSlop={(touchTarget - height) / 2}
        style={({ pressed }) => ({
          height,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 7,
          paddingLeft: android ? 12 : 13,
          paddingRight: android ? 12 : 15,
          borderWidth: android ? 0 : 1,
          borderColor: colors.primary + '38',
          borderRadius: height / 2,
          backgroundColor: pressed ? colors.accent : colors.active,
        })}
      >
        <Icon size={android ? 17 : 16} color={color} />
        <Text
          maxFontSizeMultiplier={maxTextScale}
          numberOfLines={1}
          style={{
            color,
            fontSize: android ? 13 : 14,
            fontWeight: '700',
            fontVariant: ['tabular-nums'],
          }}
        >
          {time}
        </Text>
        {android && (
          <View style={{ marginLeft: 1, transform: [{ rotate: panel.open ? '180deg' : '0deg' }] }}>
            <ChevronDown size={13} color={color} />
          </View>
        )}
      </Pressable>
      {panel.open && (
        <Popover anchor={panel.anchor} label="Сессия фокуса" onClose={panel.close}>
          <SessionPanel session={session} time={time} />
        </Popover>
      )}
    </>
  )
}

/** What the session is of, its time and its commands. */
function SessionPanel({ session, time }: { session: ShownSession; time: string }) {
  const colors = useColors()
  const { owner } = useFocus()
  const change = useChangeSession(owner)
  const buttons = useMovingRows()
  // Beside the time the largest text would leave the title a few letters in a line.
  const stacked = useWindowDimensions().fontScale > 1.3
  const { id, running } = session
  /** «Пауза» and «Продолжить» take the place of each other, so a second quick tap does nothing. */
  const toggle = () =>
    void buttons.run(() =>
      change.mutateAsync({ id, to: running ? 'pause' : 'resume' }).then(
        () => true,
        () => false,
      ),
    )
  function stop() {
    // «Продолжить» is wider than «Пауза»: «Стоп» comes under the finger as the session goes on.
    if (running && !buttons.still()) return
    change.mutate({ id, to: 'stop' })
  }
  return (
    <View testID="session-panel" style={{ gap: 13 }}>
      <View
        style={{
          flexDirection: stacked ? 'column' : 'row',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: 10,
        }}
      >
        <View style={{ flexShrink: 1 }}>
          <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '600' }}>
            {timeToolName(session.tool)}
          </Text>
          <Text
            testID="session-title"
            style={{
              marginTop: spacing['space-1'],
              color: colors['popover-foreground'],
              fontSize: 15,
              lineHeight: 20,
              fontWeight: '600',
            }}
          >
            {sessionTitle(session)}
          </Text>
        </View>
        <View style={{ gap: 2, alignItems: stacked ? 'flex-start' : 'flex-end' }}>
          <Text
            maxFontSizeMultiplier={2}
            style={{
              color: colors.primary,
              fontSize: 26,
              lineHeight: 30,
              fontWeight: '600',
              fontVariant: ['tabular-nums'],
            }}
          >
            {time}
          </Text>
          <Text style={{ color: colors['muted-foreground'], fontSize: 11 }}>
            {running ? 'Идёт фокус' : 'На паузе'}
          </Text>
        </View>
      </View>
      {change.isError && <Alert>Не удалось изменить сессию. Повторите попытку.</Alert>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5 }}>
        <Action
          label={running ? 'Пауза' : 'Продолжить'}
          icon={running ? Pause : Play}
          pill
          testID="toggle-session"
          onPress={toggle}
        />
        <Action
          label="Стоп"
          icon={Square}
          variant="text"
          pill
          testID="stop-session"
          onPress={stop}
        />
      </View>
    </View>
  )
}
