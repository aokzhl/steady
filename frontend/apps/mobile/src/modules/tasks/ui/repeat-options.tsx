import type { Repeat, RepeatKind } from '@steady/task-sync'
import { repeatChoices, repeatLabel, weekDays } from '@steady/task-sync/recurrence'
import { AccessibilityInfo, Platform, Pressable, Text, View } from 'react-native'
import { Select } from '@/shared/ui/select'
import { touchTarget, typography, useColors } from '@/shared/ui/theme'

/** How large the phone mockups draw the switch of a day of the week; its touch target is larger. */
const switchSize = 24
/** Seven switches in a row have no room for the largest text. */
const largestScale = 1.6

/** What «Раз в неделю» means, told once it is chosen. */
const weeklyNote = 'Одно дело на неделю пн–вс. День можно выбрать позже внутри недели.'

const choices = repeatChoices.map((kind) => ({ value: kind, label: repeatLabel(kind) }))

/** «Пн» to «Вс» of «По дням недели». The last chosen day stays: a repeat needs at least one. */
function WeekDaySwitches({
  days,
  onToggle,
}: {
  days: readonly number[]
  onToggle: (day: number) => void
}) {
  const colors = useColors()
  return (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        // The first and the last square stand under the edges of the field above.
        marginHorizontal: (switchSize - touchTarget) / 2,
      }}
    >
      {weekDays.map(({ day, short, label }) => {
        const chosen = days.includes(day)
        return (
          <Pressable
            key={day}
            accessibilityRole="checkbox"
            accessibilityLabel={label}
            accessibilityHint={
              chosen && days.length === 1 ? 'Нужен хотя бы один день недели' : undefined
            }
            accessibilityState={{ checked: chosen }}
            testID={'weekday-' + day}
            onPress={() => onToggle(day)}
            style={({ pressed }) => ({
              width: touchTarget,
              flexShrink: 1,
              height: touchTarget,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <View
              // Android loses the corners of a background that only changes its colour.
              key={String(chosen)}
              style={{
                minWidth: switchSize,
                minHeight: switchSize,
                alignItems: 'center',
                justifyContent: 'center',
                paddingHorizontal: 2,
                borderRadius: 7,
                backgroundColor: chosen ? colors.primary : colors.secondary,
              }}
            >
              <Text
                maxFontSizeMultiplier={largestScale}
                style={{
                  color: chosen ? colors['primary-foreground'] : colors.foreground,
                  fontSize: typography.body.size,
                  fontWeight: '500',
                }}
              >
                {short}
              </Text>
            </View>
          </Pressable>
        )
      })}
    </View>
  )
}

/** «Повторение» of «Расписание»: the kind of repeat and, for «По дням недели», its days. */
export function RepeatOptions({
  repeat,
  problem,
  onKind,
  onToggleDay,
}: {
  repeat: Repeat | null
  /** Why the task cannot repeat; a repeat it has already can still be taken away. */
  problem: string | null
  onKind: (kind: RepeatKind | null) => void
  onToggleDay: (day: number) => void
}) {
  const colors = useColors()
  const kind = repeat?.kind ?? null
  return (
    <>
      <Select
        label="Правило повторения"
        hint="Открывает выбор повтора"
        value={kind}
        valueText={repeatLabel(kind)}
        choices={problem === null ? choices : choices.filter(({ value }) => value === null)}
        disabled={problem !== null && repeat === null}
        testID="repeat-kind"
        onChange={(next) => {
          onKind(next)
          // Android reads the note itself as it comes.
          if (next === 'weekly' && kind !== next && Platform.OS === 'ios')
            AccessibilityInfo.announceForAccessibilityWithOptions(weeklyNote, { queue: true })
        }}
      />
      {repeat?.kind === 'weekly' && (
        <Text
          accessibilityLiveRegion="polite"
          style={{ color: colors['muted-foreground'], fontSize: typography.label.size - 1 }}
        >
          {weeklyNote}
        </Text>
      )}
      {repeat?.kind === 'days' && <WeekDaySwitches days={repeat.days} onToggle={onToggleDay} />}
      {problem !== null && (
        <Text style={{ color: colors['muted-foreground'], fontSize: typography.label.size }}>
          {problem}
        </Text>
      )}
    </>
  )
}
