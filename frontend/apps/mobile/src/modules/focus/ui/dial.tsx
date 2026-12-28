import type { Session } from '@steady/stores'
import type { PomodoroPlan, SessionTool } from '@steady/task-sync'
import { clockText, planLabel, sessionStatus, sessionTime } from '@steady/task-sync/time-session'
import { timeToolName } from '@steady/task-sync/time-results'
import { useEffect, useId } from 'react'
import { Text, useWindowDimensions, View } from 'react-native'
import Animated, {
  Easing,
  useAnimatedProps,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg'
import { instant, useReducedMotion } from '@/shared/lib/motion'
import { typography, useColors } from '@/shared/ui/theme'
import { usePassedMs } from '../model/session-clock'

const minute = 60_000
/** The ring of the progress stands this far inside the edge. */
const ringInset = 9
const ringWidth = 4

/** The round clock of «Фокус»: `name` over the time, `caption` under it, and the `progress` around, 0–1. */
const Dial = ({
  width,
  name,
  time,
  caption,
  progress,
  color,
}: {
  /** As the mockups draw it; a narrow screen has less room for it. */
  width: number
  name: string
  time: string
  caption: string
  progress: number
  color: string
}) => {
  const colors = useColors()
  const window = useWindowDimensions()
  const gradient = useId()
  // A large caption would not fit into the circle.
  const large = window.fontScale > 1.3
  const size = Math.min(width, window.width - 48)
  const centre = size / 2
  const radius = centre - ringInset
  const captionText = (
    <Text
      testID="dial-caption"
      style={{
        maxWidth: large ? '100%' : size * 0.74,
        textAlign: 'center',
        color: colors['muted-foreground'],
        fontSize: typography.caption.size,
        lineHeight: typography.caption.lineHeight,
      }}
    >
      {caption}
    </Text>
  )
  return (
    <View style={{ alignItems: 'center', gap: 8 }}>
      <View
        accessible
        accessibilityRole="timer"
        accessibilityLabel={[name, time, caption].filter(Boolean).join(', ')}
        testID="focus-dial"
        style={{
          width: size,
          height: size,
          alignItems: 'center',
          justifyContent: 'center',
          gap: 4,
        }}
      >
        <Svg width={size} height={size} style={{ position: 'absolute' }}>
          <Defs>
            <RadialGradient id={gradient} cx="50%" cy="50%" r="50%">
              <Stop offset="0" stopColor={colors.active} />
              <Stop offset="1" stopColor={colors.background} />
            </RadialGradient>
          </Defs>
          <Circle
            cx={centre}
            cy={centre}
            r={centre - 0.5}
            fill={`url(#${gradient})`}
            stroke={colors.border}
          />
          <Circle
            cx={centre}
            cy={centre}
            r={radius}
            fill="none"
            stroke={colors.active}
            strokeWidth={ringWidth}
          />
          {progress > 0 && (
            <Arc centre={centre} radius={radius} progress={progress} color={color} />
          )}
        </Svg>
        <Text maxFontSizeMultiplier={1.6} style={{ color, fontSize: 12, fontWeight: '600' }}>
          {name}
        </Text>
        <Text
          // It is large already, and «1000:00» has to fit as well.
          allowFontScaling={false}
          numberOfLines={1}
          adjustsFontSizeToFit
          testID="focus-time"
          style={{
            maxWidth: size * 0.78,
            color: colors.foreground,
            fontSize: typography.timer.size,
            lineHeight: typography.timer.lineHeight + 4,
            fontWeight: '600',
            letterSpacing: typography.timer.size * -0.055,
            fontVariant: ['tabular-nums'],
          }}
        >
          {time}
        </Text>
        {!large && captionText}
      </View>
      {large && captionText}
    </View>
  )
}

const AnimatedCircle = Animated.createAnimatedComponent(Circle)

/** How much of the ring has passed. The time comes once a second, and the ring goes on evenly between. */
const Arc = ({
  centre,
  radius,
  progress,
  color,
}: {
  centre: number
  radius: number
  progress: number
  color: string
}) => {
  const reduced = useReducedMotion()
  const passed = useSharedValue(progress)
  const round = 2 * Math.PI * radius
  useEffect(() => {
    passed.set(
      instant || reduced
        ? progress
        : withTiming(progress, { duration: 1000, easing: Easing.linear }),
    )
  }, [progress, reduced, passed])
  const drawn = useAnimatedProps(() => ({ strokeDashoffset: round * (1 - passed.get()) }))
  return (
    <AnimatedCircle
      cx={centre}
      cy={centre}
      r={radius}
      fill="none"
      stroke={color}
      strokeWidth={ringWidth}
      strokeDasharray={[round, round]}
      animatedProps={drawn}
      transform={`rotate(-90 ${centre} ${centre})`}
    />
  )
}

/** The dial before a session: the time its tool begins with. The `plan` is null until it is read. */
export const IdleDial = ({ tool, plan }: { tool: SessionTool; plan: PomodoroPlan | null }) => {
  const colors = useColors()
  return (
    <Dial
      width={244}
      name={timeToolName(tool)}
      time={tool === 'stopwatch' ? clockText(0) : plan ? clockText(plan.work * minute) : '--:--'}
      caption={tool === 'stopwatch' ? 'Активное время' : plan ? planLabel(plan) : ''}
      progress={0}
      color={colors.primary}
    />
  )
}

/** The dial of a session. It draws itself anew with each second, and nothing around it. */
export const SessionDial = ({ session, width }: { session: Session; width: number }) => {
  const colors = useColors()
  const passed = usePassedMs(session)
  const { data } = session
  const { pomodoro, running, tool } = data
  const paused = !running && !pomodoro?.waiting
  const left = pomodoro ? Math.max(0, pomodoro.leftMs - (running ? passed : 0)) : 0
  return (
    <Dial
      width={width}
      name={paused ? 'Пауза' : timeToolName(tool)}
      time={sessionTime(data, passed).text}
      caption={pomodoro ? sessionStatus(data) : 'Активное время'}
      progress={pomodoro ? Math.max(0, 1 - left / (pomodoro.plan[pomodoro.stage] * minute)) : 0}
      color={
        colors[
          paused
            ? 'status-pause'
            : pomodoro && pomodoro.stage !== 'work'
              ? 'status-rest'
              : 'primary'
        ]
      }
    />
  )
}
