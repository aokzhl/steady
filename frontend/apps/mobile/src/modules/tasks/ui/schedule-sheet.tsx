import type {
  BasedOn,
  Repeat,
  ScheduleRevisions,
  TaskOccurrence,
  TaskSchedule,
} from '@steady/task-sync'
import { repeatLabel } from '@steady/task-sync/recurrence'
import { isGiven, isOfWeek } from '@steady/task-sync/series'
import { unknownRepeatProblem } from '@steady/task-sync/task-refusal'
import { formatPlannedTime, minutesOfDay } from '@steady/task-sync/task-row'
import {
  chooseDay,
  chooseRepeat,
  chooseTime,
  draftOver,
  isOutsideWeek,
  openedOver,
  openSchedule,
  readDay,
  sameSchedule,
  schedulePresets,
  scheduleToApply,
  seriesNotes,
  timePresets,
  toggleWeekDay,
  typeDay,
  typedDay,
  withRevisions,
  type OpenedSchedule,
  type ScheduleDraft,
  type ScheduleNote,
} from '@steady/task-sync/task-schedule'
import { setStringAsync } from 'expo-clipboard'
import CalendarDays from 'lucide-react-native/icons/calendar-days'
import Check from 'lucide-react-native/icons/check'
import ChevronDown from 'lucide-react-native/icons/chevron-down'
import Clock from 'lucide-react-native/icons/clock'
import Copy from 'lucide-react-native/icons/copy'
import Repeat2 from 'lucide-react-native/icons/repeat-2'
import X from 'lucide-react-native/icons/x'
import type { LucideIcon } from 'lucide-react-native'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  Text,
  useWindowDimensions,
  View,
  type HostInstance,
  type ScrollViewInstance,
} from 'react-native'
import { useReveal } from '@/shared/lib/reveal'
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
import { MonthGrid, outsideOpacity } from './month-grid'
import { RepeatOptions } from './repeat-options'

/** A time of day held as minutes since midnight, on today's date, for the time field. */
function timeOfDay(minutes: number) {
  const time = new Date()
  time.setHours(0, minutes, 0, 0)
  return time
}

/** How far the mockups draw the month and the lines from the edges of the sheet. */
const edge = 13

/** Whether the largest text has no room beside another one. */
const useStacked = () => useWindowDimensions().fontScale > 1.6

/** One of a few values to choose at once: the current one is filled and told as selected. */
function Preset({
  label,
  selected,
  chip = false,
  dimmed = false,
  onPress,
}: {
  label: string
  selected: boolean
  /** It cannot be taken; a tap tells why. */
  dimmed?: boolean
  /** Small, on a surface of its own. */
  chip?: boolean
  onPress: () => void
}) {
  const colors = useColors()
  const grows = !useStacked() && !chip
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
        flex: grows ? 1 : undefined,
        minHeight: chip ? 30 : controlHeight,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: chip ? spacing['space-3'] : 2,
        borderRadius: chip ? 9 : 10,
        backgroundColor: pressed && !selected ? colors.accent : surface,
        opacity: dimmed ? outsideOpacity : 1,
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

/** «Время» or «Повтор» with its value, which opens its options; one that cannot change only reads. */
function ScheduleRow({
  icon: Icon,
  label,
  value,
  expanded,
  onPress,
  testID,
}: {
  icon: LucideIcon
  label: string
  value: string
  expanded: boolean
  /** Null for a value that cannot be changed. */
  onPress: (() => void) | null
  testID: string
}) {
  const colors = useColors()
  const stacked = useStacked()
  const row = {
    minHeight: touchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing['space-2'],
    paddingHorizontal: spacing['space-4'],
  } as const
  const content = (
    <>
      <Icon size={dimensions['icon-small']} color={colors.foreground} />
      <View style={{ flex: 1, flexDirection: stacked ? 'column' : 'row', alignItems: 'baseline' }}>
        <Text
          style={{
            flexGrow: 1,
            color: colors.foreground,
            fontSize: typography.body.size + 1,
            fontWeight: '500',
          }}
        >
          {label}
        </Text>
        <Text
          style={{
            color: colors['muted-foreground'],
            fontSize: typography.label.size,
            fontVariant: ['tabular-nums'],
          }}
        >
          {value}
        </Text>
      </View>
    </>
  )
  // «Время, не задано», «Время, 09:00»
  const name = `${label}, ${value.toLowerCase()}`
  if (onPress === null)
    return (
      <View accessible accessibilityLabel={name} testID={testID} style={row}>
        {content}
      </View>
    )
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={{ expanded }}
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => ({
        ...row,
        backgroundColor: pressed ? colors.accent : 'transparent',
      })}
    >
      {content}
      <ChevronDown size={dimensions['icon-small'] - 2} color={colors['muted-foreground']} />
    </Pressable>
  )
}

/** Whether the text of the day field is wrong, which the field tells; a day of the month is told by the notes. */
const isTypedWrong = ({ problem, typed, schedule }: ScheduleDraft) =>
  problem !== null && typed !== typedDay(schedule.day)

type Notes = ReturnType<typeof seriesNotes>

/**
 * Tells a screen reader what a choice changed in the notes of a series; Android reads a note itself
 * when its text changes. `week` is for a new day of a week, whose note always tells where it is now, and
 * `again` tells also why the same day was not taken once more.
 */
function tellNotes(
  before: Notes,
  after: Notes,
  { again, week }: { again: boolean; week: boolean },
) {
  for (const key of ['day', 'rule'] as const) {
    const [was, { text, state }] = [before[key], after[key]]
    const sameText = was.text === text
    const chosen = state !== 'told' || (week && key === 'day')
    const tells = sameText && was.state === state ? again && state === 'wrong' : chosen
    if (tells && (sameText || Platform.OS === 'ios'))
      AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true })
  }
}

/** What a choice does to the occurrence of a series and to the series, under the month. */
function SeriesNotes({ notes: { day, rule } }: { notes: Notes }) {
  const colors = useColors()
  const reveal = useReveal()
  const view = useRef<HostInstance>(null)
  const isWrong = day.state === 'wrong'
  useEffect(() => {
    if (isWrong) reveal(view)
  }, [isWrong, reveal])
  const note = ({ text, state }: ScheduleNote, testID: string) => (
    <Text
      accessibilityLiveRegion="polite"
      testID={testID}
      style={{
        fontSize: typography.caption.size,
        lineHeight: 17,
        color: {
          told: colors['muted-foreground'],
          chosen: colors.foreground,
          wrong: colors.destructive,
        }[state],
        fontWeight: state === 'chosen' ? '600' : '400',
      }}
    >
      {text}
    </Text>
  )
  return (
    <View ref={view} style={{ paddingHorizontal: 10, paddingBottom: spacing['space-2'] }}>
      {note(day, 'series-note')}
      {note(rule, 'series-rule-note')}
    </View>
  )
}

/**
 * «Расписание»: a day from the presets, the month or typed, and a time and a repeat under the month.
 * Only «Готово» applies them, over the schedule and the `revisions` it was opened with; a failed save
 * keeps it open with what was chosen. For an occurrence of a `series` another day moves this one alone
 * and the time and the repeat change the series from it on, which the notes under the month tell. A day
 * always has a date (Q8 (#136)), a week takes a day of its own or none.
 */
export function ScheduleSheet({
  schedule,
  revisions,
  series = null,
  ended = null,
  repeatProblem,
  today,
  save,
  onClose,
}: {
  schedule: TaskSchedule
  /** The revisions of `schedule`; undefined until they are known and for a task not created yet. */
  revisions?: ScheduleRevisions | undefined
  /** What the occurrence is of, or was as its series ended; both null for another task and a new one. */
  series?: TaskOccurrence['series']
  ended?: TaskOccurrence['ended']
  /** Why the task cannot repeat; null when it can. */
  repeatProblem: string | null
  today: string
  /** Applies the schedule; tells why it could not, or null. */
  save: (schedule: TaskSchedule, basedOn: BasedOn) => Promise<string | null>
  onClose: () => void
}) {
  const colors = useColors()
  const stacked = useStacked()
  const [opened, setOpened] = useState<OpenedSchedule>({ schedule, revisions, series })
  // The details may be read only after «Расписание» was opened.
  const known = withRevisions(opened, schedule, revisions)
  if (known !== opened) setOpened(known)
  const current = { schedule, revisions, series, ended }
  const [kept, setKept] = useState(() => openSchedule(schedule, today, series))
  /** What was chosen, over what the series is now. */
  const draft = draftOver(kept, opened, current)
  /** What it is chosen over. */
  const over = openedOver(kept, opened, current)
  const { day, plannedTime, repeat = null } = draft.schedule
  const isWeek = isOfWeek({ series })
  /** A repeat of a later version has no name here, and only that version changes it. */
  const unknown = series !== null && (schedule.repeat ?? null) === null
  const typedWrong = isTypedWrong(draft)
  /** Which options show under the rows. */
  const [panel, setPanel] = useState<'time' | 'repeat' | null>(null)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const { copied, copy } = useCopiedDay()
  const scroller = useRef<ScrollViewInstance>(null)
  /** How high the options were, to bring them into view as they grow. */
  const optionsHeight = useRef(0)
  const isCopied = copied !== null && copied.day === day

  function notesOf(shown: ScheduleDraft): Notes | null {
    if (!series) return null
    const { schedule: chosen, problem } = shown
    const refused = isTypedWrong(shown) ? null : problem
    const notes = seriesNotes({ series, problem: refused }, chosen, over.schedule, today)
    return unknown ? { ...notes, rule: { text: unknownRepeatProblem, state: 'told' } } : notes
  }
  const notes = notesOf(draft)
  /** Takes what the user chose; `again` for a day, which may be refused once more. */
  function change(next: ScheduleDraft, { again = false } = {}) {
    setOpened(over)
    setKept(next)
    const wrong = isTypedWrong(next) && (again || !typedWrong)
    if (wrong && Platform.OS === 'ios')
      AccessibilityInfo.announceForAccessibilityWithOptions(next.problem!, { queue: true })
    const after = notesOf(next)
    if (notes && after)
      tellNotes(notes, after, { again, week: isWeek && next.schedule.day !== day })
  }
  const choose = (next: string | null) => change(chooseDay(draft, next), { again: true })
  /** The chosen schedule; null shows what is wrong with the typed day. */
  function read() {
    const next = readDay(draft, today)
    change(next, { again: true })
    if (next.problem === null) return next.schedule
    scroller.current?.scrollTo({ y: 0 })
    return null
  }
  async function done() {
    const chosen = read()
    if (chosen === null) return
    // Nothing to apply, also over what another device changed meanwhile.
    if (sameSchedule(chosen, over.schedule)) return onClose()
    setSaving(true)
    const applied = scheduleToApply(chosen, over, current)
    const refusal = await save(applied.schedule, applied.basedOn)
    setSaving(false)
    setProblem(refusal)
    if (refusal === null) onClose()
  }
  function toggle(next: 'time' | 'repeat') {
    optionsHeight.current = 0
    setPanel(panel === next ? null : next)
  }
  function options(title: string, content: ReactNode) {
    return (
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
          {title}
        </Text>
        {content}
      </View>
    )
  }
  const line = { borderTopWidth: 1, borderTopColor: colors.border }
  return (
    <Sheet
      title="Расписание"
      testID="schedule"
      onClose={onClose}
      scroller={scroller}
      action={
        // A day of a series always has a date, and a week only its day (Q8 (#136)).
        isWeek && day !== null && !stacked ? (
          <Action
            label="Убрать день"
            variant="quiet"
            centered
            testID="clear-day"
            onPress={() => choose(null)}
          />
        ) : (
          (isWeek ? day !== null : series === null) && (
            <IconButton
              label={isWeek ? 'Убрать день' : 'Убрать дату'}
              icon={X}
              disabled={day === null}
              iconSize={dimensions['icon-small']}
              testID="clear-day"
              onPress={() => choose(null)}
            />
          )
        )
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
        <View
          style={{
            flexDirection: stacked ? 'column' : 'row',
            gap: spacing['space-1'],
            paddingHorizontal: 7,
          }}
        >
          {schedulePresets(today).map((preset) => (
            <Preset
              key={preset.label}
              label={preset.label}
              selected={preset.day === day}
              dimmed={isOutsideWeek(preset.day, draft)}
              onPress={() => choose(preset.day)}
            />
          ))}
        </View>
        <View style={{ paddingHorizontal: 9 }}>
          <TextField
            label="Дата вручную"
            labelHidden
            placeholder="ДД.ММ.ГГГГ"
            value={draft.typed}
            error={typedWrong ? draft.problem! : undefined}
            onChangeText={(typed) => change(typeDay(draft, typed))}
            onBlur={() => change(readDay(draft, today))}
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
            isGiven={(each) => isGiven(each, { series }, { day, repeat })}
            isWithin={isWeek ? (each) => !isOutsideWeek(each, draft) : null}
            onSelect={choose}
            onMonthChange={(month) => change({ ...draft, month })}
          />
          {notes && <SeriesNotes notes={notes} />}
          <View style={line}>
            <ScheduleRow
              icon={Clock}
              label="Время"
              value={plannedTime === null ? 'Не задано' : formatPlannedTime(plannedTime)}
              expanded={panel === 'time'}
              testID="schedule-time"
              onPress={unknown ? null : () => toggle('time')}
            />
            {!unknown && (
              <ScheduleRow
                icon={Repeat2}
                label="Повтор"
                value={repeatLabel(repeat?.kind ?? null)}
                expanded={panel === 'repeat'}
                testID="schedule-repeat"
                onPress={() => toggle('repeat')}
              />
            )}
          </View>
          {panel === 'time' &&
            !unknown &&
            options(
              'Время',
              <>
                <TimeField
                  label="Плановое время"
                  value={plannedTime === null ? null : timeOfDay(plannedTime)}
                  initial={timeOfDay(timePresets[0]!)}
                  valueText={plannedTime === null ? 'Не задано' : formatPlannedTime(plannedTime)}
                  onChange={(time) => change(chooseTime(draft, minutesOfDay(time), today))}
                  beside={
                    <Action
                      label="Убрать время"
                      variant="text"
                      testID="clear-time"
                      disabled={plannedTime === null}
                      onPress={() => change(chooseTime(draft, null, today))}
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
                      onPress={() => change(chooseTime(draft, minutes, today))}
                    />
                  ))}
                </View>
              </>,
            )}
          {panel === 'repeat' &&
            !unknown &&
            options(
              'Повторение',
              <RepeatOptions
                repeat={repeat}
                problem={repeatProblem}
                onKind={(kind) => change(chooseRepeat(draft, kind, today))}
                onToggleDay={(weekDay) => change(toggleWeekDay(draft, weekDay))}
              />,
            )}
        </View>
      </View>
      {isCopied && copied.failed && <Alert>Не удалось скопировать дату</Alert>}
      {problem !== null && <Alert>{problem}</Alert>}
    </Sheet>
  )
}

/** «↻» of a task that repeats. */
export function RepeatMark({ size }: { size: number }) {
  const colors = useColors()
  return <Repeat2 size={size} color={colors['muted-foreground']} />
}

/** The day and the time of a task, with the mark of its `repeat`, which open «Расписание». */
export function ScheduleChip({
  label,
  repeat,
  disabled = false,
  onPress,
}: {
  label: string
  repeat: Repeat | null
  disabled?: boolean
  onPress: () => void
}) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={repeat ? `${label}, ${repeatLabel(repeat.kind)}` : label}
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
      {repeat && <RepeatMark size={14} />}
    </Pressable>
  )
}
