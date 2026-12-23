import type { TimeResult } from '@steady/task-sync'
import { deliveryNote } from '@steady/task-sync/delivery-note'
import { dayTimeLabel, resultSpan } from '@steady/task-sync/focus-day'
import { activeTimeLabel, timeToolName } from '@steady/task-sync/time-results'
import { sessionTitle } from '@steady/task-sync/time-session'
import type { LucideIcon } from 'lucide-react-native'
import Clock3 from 'lucide-react-native/icons/clock-3'
import Timer from 'lucide-react-native/icons/timer'
import type { PropsWithChildren, ReactNode } from 'react'
import { Text, View } from 'react-native'
import { whileStale } from '@/shared/lib/shown-again'
import { Action } from '@/shared/ui/action'
import { spacing, surfaceRadius, typography, useColors } from '@/shared/ui/theme'
import { useDayResults } from '../model/time-results'
import { ResultNote } from './result-note'

function Card({
  title,
  testID,
  action,
  children,
}: PropsWithChildren<{ title: string; testID: string; action?: ReactNode }>) {
  const colors = useColors()
  return (
    <View
      testID={testID}
      style={{
        gap: spacing['space-2'],
        paddingVertical: 14,
        paddingHorizontal: spacing['space-4'],
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: surfaceRadius,
        backgroundColor: colors.card,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          columnGap: 10,
        }}
      >
        <Text
          accessibilityRole="header"
          style={{ color: colors.foreground, fontSize: typography.label.size, fontWeight: '600' }}
        >
          {title}
        </Text>
        {action}
      </View>
      {children}
    </View>
  )
}

function DayLine({ icon: Icon, name, value }: { icon?: LucideIcon; name: string; value: string }) {
  const colors = useColors()
  return (
    <View
      accessible
      accessibilityLabel={`${name}: ${value}`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
    >
      {Icon && <Icon size={14} color={colors['muted-foreground']} />}
      <Text
        style={{ flex: 1, color: colors['muted-foreground'], fontSize: typography.label.size + 1 }}
      >
        {name}
      </Text>
      <Text
        style={{
          color: colors.foreground,
          fontSize: typography.label.size + 1,
          fontWeight: '600',
          fontVariant: ['tabular-nums'],
        }}
      >
        {value}
      </Text>
    </View>
  )
}

function Result({ result, today }: { result: TimeResult; today: string }) {
  const colors = useColors()
  const title = sessionTitle(result)
  const note = deliveryNote(result.delivery)
  const when = `${timeToolName(result.tool)} · ${resultSpan(result, today)}`
  const time = activeTimeLabel(result)
  return (
    <View
      accessible
      accessibilityLabel={[title, when, note, time].filter(Boolean).join(', ')}
      testID="last-result"
      style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text
          numberOfLines={2}
          style={{ color: colors.foreground, fontSize: typography.label.size + 1 }}
        >
          {title}
        </Text>
        <Text style={{ color: colors['muted-foreground'], fontSize: typography.caption.size }}>
          {when}
          <ResultNote delivery={result.delivery} />
        </Text>
      </View>
      <Text
        style={{
          maxWidth: '45%',
          textAlign: 'right',
          color: colors.foreground,
          fontSize: typography.label.size + 1,
          fontWeight: '600',
          fontVariant: ['tabular-nums'],
        }}
      >
        {time}
      </Text>
    </View>
  )
}

/**
 * «Итог дня» and «Последние записи»: only what is saved, on any device of the account; the session that
 * goes on is not in it (Q12 (#136)).
 */
export function FocusDay({
  owner,
  today,
  opening,
  onTimeline,
  onRetry,
}: {
  owner: string
  today: string
  opening: number
  /** Opens «Хронология» of the day. */
  onTimeline: () => void
  /** Opens the file anew. */
  onRetry: () => void
}) {
  const colors = useColors()
  const { day, last, failed, stale } = useDayResults(owner, today, opening)
  if (failed)
    return (
      <Card title="Последние записи" testID="last-results">
        <Text
          accessibilityRole="alert"
          style={{ color: colors.destructive, fontSize: typography.label.size + 1 }}
        >
          Не удалось прочитать записи. Повторите попытку.
        </Text>
        <Action label="Повторить" variant="secondary" testID="retry-results" onPress={onRetry} />
      </Card>
    )
  if (day === null || last === null) return null
  return (
    <View style={[{ gap: spacing['space-3'] }, whileStale(stale)]}>
      <Card title="Итог дня" testID="focus-day">
        <Text
          testID="day-time"
          maxFontSizeMultiplier={1.6}
          style={{
            color: colors.foreground,
            fontSize: 28,
            lineHeight: 34,
            fontWeight: '700',
            letterSpacing: -1.1,
          }}
        >
          {dayTimeLabel(day.seconds)}
        </Text>
        <DayLine
          icon={Timer}
          name={timeToolName('pomodoro')}
          value={dayTimeLabel(day.byTool.pomodoro)}
        />
        <DayLine
          icon={Clock3}
          name={timeToolName('stopwatch')}
          value={dayTimeLabel(day.byTool.stopwatch)}
        />
        {/* Only of earlier results. */}
        {day.byTool.timer > 0 && (
          <DayLine name={timeToolName('timer')} value={dayTimeLabel(day.byTool.timer)} />
        )}
        <DayLine name="Полные помодоро" value={String(day.fullPomodoros)} />
      </Card>
      <Card
        title="Последние записи"
        testID="last-results"
        action={
          <Action
            label="Хронология"
            accessibilityLabel="Хронология за сегодня"
            variant="link"
            centered
            testID="open-timeline"
            onPress={onTimeline}
          />
        }
      >
        {last.length === 0 ? (
          <Text style={{ color: colors['muted-foreground'], fontSize: typography.label.size + 1 }}>
            Записей пока нет. Они появятся после первой сессии.
          </Text>
        ) : (
          last.map((result) => <Result key={result.id} result={result} today={today} />)
        )}
      </Card>
    </View>
  )
}
