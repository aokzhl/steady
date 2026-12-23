import type { TaskSchedule } from '@steady/task-sync'
import { formatPlannedTime, minutesOfDay } from '@steady/task-sync/task-row'
import {
  chooseDay,
  chooseTime,
  openSchedule,
  readDay,
  sameSchedule,
  schedulePresets,
  timePresets,
  typeDay,
  withRevision,
  type OpenedSchedule,
} from '@steady/task-sync/task-schedule'
import { setStringAsync } from 'expo-clipboard'
import CalendarDays from 'lucide-react-native/icons/calendar-days'
import Check from 'lucide-react-native/icons/check'
import ChevronDown from 'lucide-react-native/icons/chevron-down'
import Clock from 'lucide-react-native/icons/clock'
import Copy from 'lucide-react-native/icons/copy'
import X from 'lucide-react-native/icons/x'
import { useRef, useState } from 'react'
import { AccessibilityInfo, Pressable, Text, View, type ScrollViewInstance } from 'react-native'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { IconButton } from '@/shared/ui/icon-button'
import { Sheet } from '@/shared/ui/sheet'
import { TextField } from '@/shared/ui/text-field'
import {
  controlHeight,
  dimensions,
  spacing,
  touchSlop,
  touchTarget,
  typography,
  useColors,
} from '@/shared/ui/theme'
import { TimeField } from '@/shared/ui/time-field'
import { MonthGrid } from './month-grid'

/** A time of day held as minutes since midnight, on today's date, for the time field. */
function timeOfDay(minutes: number) {
  const time = new Date()
  time.setHours(0, minutes, 0, 0)
  return time
}

/** How far the mockups draw the month and the lines from the edges of the sheet. */
const edge = 13

/** One of a few values to choose at once: the current one is filled and told as selected. */
function Preset({
  label,
  selected,
  chip = false,
  onPress,
}: {
  label: string
  selected: boolean
  /** Small, on a surface of its own. */
  chip?: boolean
  onPress: () => void
}) {
  const colors = useColors()
  const surface = chip
    ? selected
      ? colors.primary
      : colors.secondary
    : selected
      ? colors.secondary
      : 'transparent'
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      hitSlop={chip ? { top: 6, bottom: 8 } : touchSlop}
      style={({ pressed }) => ({
        flex: chip ? undefined : 1,
        minHeight: chip ? 30 : controlHeight,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: chip ? spacing['space-3'] : 2,
        borderRadius: chip ? 9 : 10,
        backgroundColor: pressed && !selected ? colors.accent : surface,
      })}
    >
      <Text
        style={{
          textAlign: 'center',
          color: chip && selected ? colors['primary-foreground'] : colors.foreground,
          fontSize: typography.label.size,
          fontWeight: '500',
          fontVariant: ['tabular-nums'],
        }}
      >
        {label}
      </Text>
    </Pressable>
  )
}

/** «Скопировать дату»: puts the chosen day into the clipboard as the day field reads it back. */
function useCopiedDay() {
  const [copied, setCopied] = useState<{ day: string; failed: boolean } | null>(null)
  return {
    copied,
    async copy(day: string) {
      const done = await setStringAsync(day).catch(() => false)
      setCopied({ day, failed: !done })
      if (done) AccessibilityInfo.announceForAccessibility('Дата скопирована')
    },
  }
}

/**
 * «Расписание» of a one-off task: a day from the presets, the month or typed, and a time under the
 * month. Only «Готово» applies them, over the schedule and the `revision` it was opened with; a
 * failed save keeps it open with what was chosen.
 */
export function ScheduleSheet({
  schedule,
  revision,
  today,
  save,
  onClose,
}: {
  schedule: TaskSchedule
  /** The revision of `schedule`; undefined until it is known and for a task not created yet. */
  revision?: number | undefined
  today: string
  save: (schedule: TaskSchedule, basedOn: number | undefined) => Promise<boolean>
  onClose: () => void
}) {
  const colors = useColors()
  const [opened, setOpened] = useState<OpenedSchedule>({ schedule, revision })
  // The details may be read only after «Расписание» was opened.
  const known = withRevision(opened, schedule, revision)
  if (known !== opened) setOpened(known)
  const [draft, setDraft] = useState(() => openSchedule(schedule, today))
  const { day, plannedTime } = draft.schedule
  const [timing, setTiming] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const { copied, copy } = useCopiedDay()
  const scroller = useRef<ScrollViewInstance>(null)
  /** How high the options of the time were, to bring them into view as they grow. */
  const optionsHeight = useRef(0)
  const isCopied = copied !== null && copied.day === day

  /** The chosen schedule; null shows what is wrong with the typed day. */
  function read() {
    const next = readDay(draft, today)
    setDraft(next)
    if (next.problem === null) return next.schedule
    scroller.current?.scrollTo({ y: 0 })
    return null
  }
  async function done() {
    const chosen = read()
    if (chosen === null) return
    // Nothing to apply, also over what another device changed meanwhile.
    if (sameSchedule(chosen, opened.schedule)) return onClose()
    setSaving(true)
    const saved = await save(chosen, opened.revision)
    setSaving(false)
    setFailed(!saved)
    if (saved) onClose()
  }
  const line = { borderTopWidth: 1, borderTopColor: colors.border }
  return (
    <Sheet
      title="Расписание"
      testID="schedule"
      onClose={onClose}
      scroller={scroller}
      action={
        <IconButton
          label="Убрать дату"
          icon={X}
          disabled={day === null}
          iconSize={dimensions['icon-small']}
          testID="clear-day"
          onPress={() => setDraft(chooseDay(draft, null))}
        />
      }
      footer={
        <>
          <IconButton
            label={isCopied && !copied.failed ? 'Дата скопирована' : 'Скопировать дату'}
            icon={isCopied && !copied.failed ? Check : Copy}
            iconSize={dimensions['icon-small'] + 2}
            testID="copy-day"
            disabled={day === null}
            onPress={() => {
              const chosen = read()
              if (chosen?.day) void copy(chosen.day)
            }}
          />
          <View style={{ flex: 1 }} />
          <Action label="Отмена" variant="text" onPress={onClose} />
          <Action
            label="Готово"
            testID="save-schedule"
            disabled={saving}
            onPress={() => void done()}
          />
        </>
      }
    >
      <View style={{ marginHorizontal: edge - spacing['space-5'], gap: spacing['space-2'] }}>
        <View style={{ flexDirection: 'row', gap: spacing['space-1'], paddingHorizontal: 7 }}>
          {schedulePresets(today).map((preset) => (
            <Preset
              key={preset.label}
              label={preset.label}
              selected={preset.day === day}
              onPress={() => setDraft(chooseDay(draft, preset.day))}
            />
          ))}
        </View>
        <View style={{ paddingHorizontal: 9 }}>
          <TextField
            label="Дата вручную"
            labelHidden
            placeholder="ДД.ММ.ГГГГ"
            value={draft.typed}
            error={draft.problem ?? undefined}
            onChangeText={(typed) => setDraft(typeDay(draft, typed))}
            onBlur={() => setDraft(readDay(draft, today))}
            keyboardType="numbers-and-punctuation"
            autoCorrect={false}
            returnKeyType="done"
            submitBehavior="blurAndSubmit"
            testID="schedule-day"
            style={{ minHeight: controlHeight, borderRadius: 10 }}
          />
        </View>
        <View>
          <MonthGrid
            month={draft.month}
            selected={day}
            today={today}
            onSelect={(day) => setDraft(chooseDay(draft, day))}
            onMonthChange={(month) => setDraft({ ...draft, month })}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Время, ${plannedTime === null ? 'не задано' : formatPlannedTime(plannedTime)}`}
            accessibilityState={{ expanded: timing }}
            testID="schedule-time"
            onPress={() => {
              optionsHeight.current = 0
              setTiming(!timing)
            }}
            style={({ pressed }) => ({
              minHeight: touchTarget,
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing['space-2'],
              paddingHorizontal: spacing['space-4'],
              backgroundColor: pressed ? colors.accent : 'transparent',
              ...line,
            })}
          >
            <Clock size={dimensions['icon-small']} color={colors.foreground} />
            <Text
              style={{
                flex: 1,
                color: colors.foreground,
                fontSize: typography.body.size + 1,
                fontWeight: '500',
              }}
            >
              Время
            </Text>
            <Text
              style={{
                color: colors['muted-foreground'],
                fontSize: typography.label.size,
                fontVariant: ['tabular-nums'],
              }}
            >
              {plannedTime === null ? 'Не задано' : formatPlannedTime(plannedTime)}
            </Text>
            <ChevronDown size={dimensions['icon-small'] - 2} color={colors['muted-foreground']} />
          </Pressable>
          {timing && (
            <View
              onLayout={({ nativeEvent: { layout } }) => {
                if (layout.height > optionsHeight.current) scroller.current?.scrollToEnd()
                optionsHeight.current = layout.height
              }}
              style={{
                gap: spacing['space-2'],
                paddingTop: spacing['space-2'],
                paddingHorizontal: 9,
                ...line,
              }}
            >
              <Text
                accessibilityRole="header"
                style={{
                  color: colors.foreground,
                  fontSize: typography.label.size - 1,
                  fontWeight: '600',
                }}
              >
                Время
              </Text>
              <TimeField
                label="Плановое время"
                value={plannedTime === null ? null : timeOfDay(plannedTime)}
                initial={timeOfDay(timePresets[0]!)}
                valueText={plannedTime === null ? 'Не задано' : formatPlannedTime(plannedTime)}
                onChange={(time) => setDraft(chooseTime(draft, minutesOfDay(time), today))}
                beside={
                  <Action
                    label="Убрать время"
                    variant="text"
                    testID="clear-time"
                    disabled={plannedTime === null}
                    onPress={() => setDraft(chooseTime(draft, null, today))}
                  />
                }
              />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {timePresets.map((minutes) => (
                  <Preset
                    key={minutes}
                    chip
                    label={formatPlannedTime(minutes)}
                    selected={minutes === plannedTime}
                    onPress={() => setDraft(chooseTime(draft, minutes, today))}
                  />
                ))}
              </View>
            </View>
          )}
        </View>
      </View>
      {isCopied && copied.failed && <Alert>Не удалось скопировать дату</Alert>}
      {failed && <Alert>Не удалось сохранить задачу. Повторите попытку.</Alert>}
    </Sheet>
  )
}

export function ScheduleChip({
  label,
  disabled = false,
  onPress,
}: {
  label: string
  disabled?: boolean
  onPress: () => void
}) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Открывает расписание"
      accessibilityState={{ disabled }}
      testID="schedule-chip"
      disabled={disabled}
      onPress={onPress}
      hitSlop={touchSlop}
      style={({ pressed }) => ({
        alignSelf: 'flex-start',
        minHeight: controlHeight,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing['space-2'],
        paddingHorizontal: spacing['space-3'],
        borderRadius: 12,
        backgroundColor: pressed ? colors.accent : colors.secondary,
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <CalendarDays size={dimensions['icon-small']} color={colors['secondary-foreground']} />
      <Text
        style={{
          color: colors['secondary-foreground'],
          fontSize: typography.body.size,
          fontWeight: '500',
        }}
      >
        {label}
      </Text>
    </Pressable>
  )
}
