import type { ActiveSession } from '@steady/task-sync'
import { sessionStatus, sessionTime, sessionTitle } from '@steady/task-sync/time-session'
import { timeToolName } from '@steady/task-sync/time-results'
import ArrowUpRight from 'lucide-react-native/icons/arrow-up-right'
import ChevronDown from 'lucide-react-native/icons/chevron-down'
import CircleAlert from 'lucide-react-native/icons/circle-alert'
import Coffee from 'lucide-react-native/icons/coffee'
import Pause from 'lucide-react-native/icons/pause'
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
import { useMenuAnchor } from '@/shared/ui/menu'
import { Popover } from '@/shared/ui/popover'
import { controlHeight, spacing, touchSlop, touchTarget, useColors } from '@/shared/ui/theme'
import { usePassedMs, useSaveSession, type ShownSession } from '../model/session'
import { useFocus } from './focus-provider'
import { SessionActions } from './session-actions'

const android = Platform.OS === 'android'

/** How high the mockups draw the capsule of iPhone and the chip of Android. */
const height = android ? 44 : 38
/** Up to this size «1000:00» still fits between the buttons of a bar 320 pt wide. */
const maxTextScale = 1.6

/** What goes on with a session, with its icon and colour. */
function stateOf({
  running,
  pomodoro,
  unsaved,
}: Pick<ActiveSession, 'running' | 'pomodoro' | 'unsaved'>) {
  const resting = pomodoro !== null && pomodoro.stage !== 'work'
  const status = running
    ? resting
      ? 'Идёт отдых'
      : 'Идёт фокус'
    : pomodoro?.waiting
      ? 'Ожидание'
      : 'На паузе'
  if (unsaved) return { status, icon: CircleAlert, color: 'destructive' } as const
  if (!running) return { status, icon: Pause, color: 'status-pause' } as const
  return resting
    ? ({ status, icon: Coffee, color: 'status-rest' } as const)
    : ({ status, icon: Timer, color: 'primary' } as const)
}

/** «Секундомер», «Помодоро · Интервал 1 из 4». */
const stageOf = (session: ShownSession) =>
  session.pomodoro
    ? `${timeToolName(session.tool)} · ${sessionStatus(session)}`
    : timeToolName(session.tool)

/**
 * The session in the top bar: its time, which opens the panel with its commands. It draws itself anew
 * each second, and nothing around it. While the session is not saved, the capsule of iPhone says
 * «Повторить» and does it, as the mockups draw it; the chip of Android has it in the panel.
 */
export function SessionIndicator({ session }: { session: ShownSession }) {
  const colors = useColors()
  const trigger = useRef<HostInstance>(null)
  const panel = useMenuAnchor(trigger)
  const { owner } = useFocus()
  const save = useSaveSession(owner)
  const time = sessionTime(session, usePassedMs(session)).text
  const state = stateOf(session)
  const color = colors[state.color]
  const Icon = state.icon
  const retries = session.unsaved && !android
  const told = [stageOf(session), time, session.running ? 'идёт' : state.status.toLowerCase()].join(
    ', ',
  )
  return (
    <>
      <Pressable
        ref={trigger}
        accessibilityRole="button"
        accessibilityLabel={
          retries
            ? `Не удалось сохранить сессию, ${time}. Повторить`
            : session.unsaved
              ? told + ', не сохранено'
              : told
        }
        accessibilityState={retries ? { busy: save.isPending } : { expanded: panel.open }}
        testID="session-indicator"
        disabled={retries && save.isPending}
        onPress={retries ? () => save.mutate() : panel.show}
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
          borderColor: colors[session.unsaved ? 'destructive' : 'primary'] + '38',
          borderRadius: height / 2,
          backgroundColor: session.unsaved
            ? colors.destructive + '1F'
            : pressed
              ? colors.accent
              : colors.active,
          opacity: retries && (pressed || save.isPending) ? 0.6 : 1,
        })}
      >
        <Icon size={android ? 17 : 16} color={color} />
        <Text
          maxFontSizeMultiplier={retries ? 1.2 : maxTextScale}
          numberOfLines={1}
          style={{
            color,
            fontSize: android ? 13 : 14,
            fontWeight: '700',
            fontVariant: ['tabular-nums'],
          }}
        >
          {retries ? 'Повторить' : time}
        </Text>
        {android && (
          <View style={{ marginLeft: 1, transform: [{ rotate: panel.open ? '180deg' : '0deg' }] }}>
            <ChevronDown size={13} color={color} />
          </View>
        )}
      </Pressable>
      {panel.open && (
        <Popover anchor={panel.anchor} label="Сессия фокуса" onClose={panel.close}>
          <SessionPanel session={session} time={time} status={state.status} onClose={panel.close} />
        </Popover>
      )}
    </>
  )
}

/** What the session is of, its time and its commands. */
function SessionPanel({
  session,
  time,
  status,
  onClose,
}: {
  session: ShownSession
  time: string
  status: string
  onClose: () => void
}) {
  const colors = useColors()
  const { openFocus } = useFocus()
  // Beside the time the largest text would leave the title a few letters in a line.
  const stacked = useWindowDimensions().fontScale > 1.3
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
            {stageOf(session)}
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
          <Text style={{ color: colors['muted-foreground'], fontSize: 11 }}>{status}</Text>
        </View>
      </View>
      <SessionActions session={session} panel />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Открыть фокус"
        testID="open-focus"
        hitSlop={touchSlop}
        onPress={() => {
          onClose()
          openFocus()
        }}
        style={({ pressed }) => ({
          minHeight: controlHeight,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: spacing['space-2'],
          paddingHorizontal: 13,
          borderRadius: 10,
          backgroundColor: pressed ? colors.accent : 'transparent',
        })}
      >
        <Text style={{ flexShrink: 1, color: colors.primary, fontSize: 15, fontWeight: '500' }}>
          Открыть фокус
        </Text>
        <ArrowUpRight size={16} color={colors.primary} />
      </Pressable>
    </View>
  )
}
