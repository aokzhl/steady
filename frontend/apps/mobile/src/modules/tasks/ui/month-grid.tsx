import { givenDayLabel } from '@steady/task-sync/series'
import { monthDays } from '@steady/task-sync/task-schedule'
import ChevronLeft from 'lucide-react-native/icons/chevron-left'
import ChevronRight from 'lucide-react-native/icons/chevron-right'
import { Pressable, Text, View } from 'react-native'
import { IconButton } from '@/shared/ui/icon-button'
import { controlHeight, dimensions, spacing, typography, useColors } from '@/shared/ui/theme'

const monthNames = [
  'январь',
  'февраль',
  'март',
  'апрель',
  'май',
  'июнь',
  'июль',
  'август',
  'сентябрь',
  'октябрь',
  'ноябрь',
  'декабрь',
]
const weekDays = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс']

/** How high the phone mockups draw a day; the days leave no gap between their touch targets. */
const dayHeight = 36

/** Seven columns have no room for the largest text. */
const largestScale = 1.6
/** How faint a day is that a week cannot be moved to; a tap still tells why. */
export const outsideOpacity = 0.35
/** What a screen reader hears after its name. */
export const outsideLabel = 'вне недели дела'

/** «четверг, 24 декабря 2026 г.» */
function spokenDay(day: string) {
  // In UTC, so the time zone of the phone cannot shift the day.
  return new Date(day + 'T00:00:00Z').toLocaleDateString('ru-RU', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

/** The first day of the month `step` months from the one of `day`. */
function monthFrom(day: string, step: number) {
  const [year, month] = day.split('-').map(Number)
  return new Date(Date.UTC(year!, month! - 1 + step, 1)).toISOString().slice(0, 10)
}

/**
 * A month to choose one day from, six weeks from Monday. Today is bold and underlined and the
 * chosen day filled, so neither is told by its colour alone. A dot marks the days a repeat gives, and
 * the days `isWithin` a week stand out for an occurrence of it.
 */
export function MonthGrid({
  month,
  selected,
  today,
  isGiven,
  isWithin = null,
  onSelect,
  onMonthChange,
}: {
  /** A day of the month in view, `YYYY-MM-DD` as every day here. */
  month: string
  selected: string | null
  today: string
  /** Whether the task repeats on a day. */
  isGiven: (day: string) => boolean
  /** Whether a day is of the week the only days to choose are of; null when every day is. */
  isWithin?: ((day: string) => boolean) | null
  onSelect: (day: string) => void
  onMonthChange: (month: string) => void
}) {
  const colors = useColors()
  const days = monthDays(month)
  const [year, number] = month.split('-').map(Number)
  const step = (label: string, icon: typeof ChevronLeft, by: number) => (
    <IconButton
      label={label}
      icon={icon}
      iconSize={dimensions['icon-small']}
      onPress={() => onMonthChange(monthFrom(month, by))}
    />
  )
  return (
    <View
      style={{
        paddingHorizontal: spacing['space-2'],
        paddingBottom: spacing['space-2'],
        backgroundColor: colors.background,
      }}
    >
      <View style={{ height: controlHeight, flexDirection: 'row', alignItems: 'center' }}>
        {step('Предыдущий месяц', ChevronLeft, -1)}
        <Text
          accessibilityRole="header"
          accessibilityLiveRegion="polite"
          testID="schedule-month"
          maxFontSizeMultiplier={largestScale}
          style={{
            flex: 1,
            textAlign: 'center',
            color: colors.foreground,
            fontSize: typography.body.size,
            fontWeight: '500',
          }}
        >
          {`${monthNames[number! - 1]} ${year}`}
        </Text>
        {step('Следующий месяц', ChevronRight, 1)}
      </View>
      {/* The name of each day says its weekday. */}
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ flexDirection: 'row' }}
      >
        {weekDays.map((name) => (
          <Text
            key={name}
            maxFontSizeMultiplier={largestScale}
            style={{
              flex: 1,
              paddingVertical: 2,
              textAlign: 'center',
              color: colors['muted-foreground'],
              fontSize: typography.label.size,
            }}
          >
            {name}
          </Text>
        ))}
      </View>
      {Array.from({ length: days.length / 7 }, (_, week) => (
        <View key={week} style={{ flexDirection: 'row' }}>
          {days.slice(week * 7, week * 7 + 7).map((day) => {
            const chosen = day === selected
            const current = day === today
            const given = isGiven(day)
            const within = isWithin?.(day) ?? null
            return (
              <Pressable
                key={day}
                accessibilityRole="button"
                accessibilityLabel={
                  spokenDay(day) +
                  (current ? ', сегодня' : '') +
                  (given ? ', ' + givenDayLabel : '') +
                  (within === false ? ', ' + outsideLabel : '')
                }
                accessibilityState={{ selected: chosen }}
                testID={'day-' + day}
                onPress={() => onSelect(day)}
                style={{ flex: 1, paddingVertical: 1 }}
              >
                {({ pressed }) => (
                  <View
                    // Android loses the corners of a background that only changes its colour.
                    key={String(chosen)}
                    style={{
                      minHeight: dayHeight,
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: 6,
                      backgroundColor: chosen
                        ? colors.primary
                        : pressed
                          ? colors.accent
                          : within
                            ? colors.accent + 'B3'
                            : 'transparent',
                      opacity: within === false ? outsideOpacity : 1,
                    }}
                  >
                    <Text
                      maxFontSizeMultiplier={largestScale}
                      style={{
                        color: chosen
                          ? colors['primary-foreground']
                          : day.slice(0, 7) === month.slice(0, 7)
                            ? colors.foreground
                            : colors['muted-foreground'],
                        fontSize: typography.body.size + 1,
                        fontWeight: current ? '700' : '400',
                        fontVariant: ['tabular-nums'],
                      }}
                    >
                      {Number(day.slice(8))}
                    </Text>
                    {current && (
                      <View
                        style={{
                          position: 'absolute',
                          bottom: 6,
                          width: 16,
                          height: 2,
                          borderRadius: 1,
                          backgroundColor: chosen
                            ? colors['primary-foreground']
                            : colors.foreground,
                        }}
                      />
                    )}
                    {given && !chosen && (
                      <View
                        style={{
                          position: 'absolute',
                          bottom: 1,
                          width: 4,
                          height: 4,
                          borderRadius: 2,
                          backgroundColor: colors.primary,
                        }}
                      />
                    )}
                  </View>
                )}
              </Pressable>
            )
          })}
        </View>
      ))}
    </View>
  )
}
