import type { TaskListItem } from '@steady/task-sync'
import { dayTasksLabel, dayTitle, monthDays, monthOf } from '@steady/task-sync/calendar'
import { projectColorToken } from '@steady/task-sync/project'
import { memo, useMemo } from 'react'
import { Pressable, Text, View } from 'react-native'
import { spacing, useColors } from '@/shared/ui/theme'
import { weekDayNames, weekDayOf } from '../model/week-days'

const shortNames = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс']

/** How high the phone mockups draw a day, and the gap between two, which the touch targets share. */
const dayHeight = 43
const gap = 2
/** Seven columns have no room for the largest text. */
const largestScale = 1.6
/** How many projects a day shows by their dots. */
const dotCount = 3

type Dot = ReturnType<typeof dotOf>
const dotOf = ({ project }: Pick<TaskListItem, 'project'>) =>
  projectColorToken(project?.color ?? null) ?? 'muted-foreground'

/**
 * One day of the month. Its properties are plain values, so choosing another day or a change of one
 * task draws only the days that differ.
 */
const Day = memo(function Day({
  day,
  today,
  outside,
  chosen,
  count,
  dots,
  onChoose,
}: {
  day: string
  today: string
  /** It is of a month beside the one on screen. */
  outside: boolean
  chosen: boolean
  /** How many tasks it shows; null until they are read. */
  count: number | null
  /** The colours of the first ones, joined by a space. */
  dots: string
  onChoose: (day: string) => void
}) {
  const colors = useColors()
  const current = day === today
  const color = chosen
    ? 'primary-foreground'
    : current
      ? 'primary'
      : outside
        ? 'muted-foreground'
        : 'foreground'
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        count === null ? 'Задачи на ' + dayTitle(day, today) : dayTasksLabel(day, today, count),
        weekDayNames[weekDayOf(day)],
        ...(current ? ['сегодня'] : []),
      ].join(', ')}
      accessibilityState={{ selected: chosen }}
      testID={'calendar-day-' + day}
      onPress={() => onChoose(day)}
      hitSlop={gap / 2}
      style={{ flex: 1 }}
    >
      {({ pressed }) => (
        <View
          // Android loses the corners of a background that only changes its colour.
          key={String(chosen)}
          style={{
            minHeight: dayHeight,
            alignItems: 'center',
            justifyContent: 'center',
            gap: 3,
            borderWidth: 1,
            borderRadius: 11,
            borderColor: current && !chosen ? colors.ring + '48' : 'transparent',
            backgroundColor: chosen ? colors.primary : pressed ? colors.card : 'transparent',
          }}
        >
          <Text
            maxFontSizeMultiplier={largestScale}
            style={{
              color: colors[color],
              fontSize: 13,
              fontWeight: '600',
              fontVariant: ['tabular-nums'],
            }}
          >
            {Number(day.slice(8))}
          </Text>
          <View style={{ height: 4, flexDirection: 'row', gap: 2 }}>
            {dots !== '' &&
              dots.split(' ').map((dot, index) => (
                <View
                  key={index}
                  style={{
                    width: 4,
                    height: 4,
                    borderRadius: 2,
                    backgroundColor: colors[chosen ? 'primary-foreground' : (dot as Dot)],
                  }}
                />
              ))}
          </View>
        </View>
      )}
    </Pressable>
  )
})

/**
 * The weeks of `month` from Monday with the days of the months beside it, muted. A day shows up to
 * three dots of the projects of its tasks and tells their number to a screen reader; today has an
 * outline, the chosen day is filled.
 */
export const MonthGrid = memo(function MonthGrid({
  month,
  today,
  chosen,
  tasks,
  isRead,
  onChoose,
}: {
  /** `YYYY-MM` */
  month: string
  today: string
  chosen: string
  /** What each day shows. */
  tasks: ReadonlyMap<string, readonly TaskListItem[]>
  /** Whether `tasks` are of this month; until then a day without any may have some. */
  isRead: boolean
  onChoose: (day: string) => void
}) {
  const colors = useColors()
  const weeks = useMemo(() => {
    const days = monthDays(month)
    return Array.from({ length: days.length / 7 }, (_, week) => days.slice(week * 7, week * 7 + 7))
  }, [month])
  return (
    <View style={{ gap }}>
      {/* The name of each day says its weekday. */}
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ flexDirection: 'row', gap }}
      >
        {shortNames.map((name) => (
          <Text
            key={name}
            maxFontSizeMultiplier={largestScale}
            numberOfLines={1}
            style={{
              flex: 1,
              paddingTop: spacing['space-1'],
              paddingBottom: spacing['space-2'],
              textAlign: 'center',
              color: colors['muted-foreground'],
              fontSize: 10,
              fontWeight: '600',
              textTransform: 'uppercase',
            }}
          >
            {name}
          </Text>
        ))}
      </View>
      {weeks.map((week, row) => (
        // By their places: another month changes the days in them and makes no new ones.
        <View key={row} style={{ flexDirection: 'row', gap }}>
          {week.map((day, column) => {
            const shown = tasks.get(day)
            return (
              <Day
                key={column}
                day={day}
                today={today}
                outside={monthOf(day) !== month}
                chosen={day === chosen}
                count={shown?.length ?? (isRead ? 0 : null)}
                dots={shown?.slice(0, dotCount).map(dotOf).join(' ') ?? ''}
                onChoose={onChoose}
              />
            )
          })}
        </View>
      ))}
    </View>
  )
})
