import type { TaskParent, TaskProject } from '@steady/task-sync'
import { repeatLabel } from '@steady/task-sync/recurrence'
import { newSubtaskNote, repeatOf } from '@steady/task-sync/series'
import { projectLabel } from '@steady/task-sync/project'
import { listTitle } from '@steady/task-sync/task-list'
import { progressOf } from '@steady/task-sync/subtask'
import { scheduleChipLabel, seriesPlaceLabel } from '@steady/task-sync/task-row'
import CalendarDays from 'lucide-react-native/icons/calendar-days'
import ChevronRight from 'lucide-react-native/icons/chevron-right'
import Folder from 'lucide-react-native/icons/folder'
import type { LucideIcon } from 'lucide-react-native'
import { observer } from 'mobx-react-lite'
import { useState, type ReactNode } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import { FocusHistory, TaskTools } from '@/modules/focus'
import { LabelsField } from '@/modules/labels'
import { ProjectDot, ProjectPicker } from '@/modules/projects'
import { useLeftField } from '@/shared/lib/left-field'
import { Alert } from '@/shared/ui/alert'
import { Input } from '@/shared/ui/input'
import { returnKey } from '@/shared/ui/text-field'
import { dimensions, spacing, touchTarget, typography, useColors } from '@/shared/ui/theme'
import type { NoteEditor } from '../model/note-editor'
import type { TaskSheet } from '../model/task-sheet'
import { markFailed } from './details-problems'
import { NoteField } from './note-field'
import { PriorityPicker } from './priority'
import { ScheduleChip, ScheduleSheet } from './schedule-sheet'
import { SubtasksField } from './subtasks-field'

// The fields of the details. Each follows its own part of the sheet: a change of one draws no other.

type FieldProps = { sheet: TaskSheet }

const titleSize = dimensions['detail-title'] + 2
const titleFont = {
  fontSize: titleSize,
  lineHeight: titleSize * 1.25,
  fontWeight: '700',
  letterSpacing: -0.8,
} as const

/**
 * The project of the task above its title, «Входящие» without one, and which day or week of a
 * repeating task this is, whatever day it was moved to.
 */
const ProjectLine = observer(function ProjectLine({
  project,
  place,
}: {
  project: TaskProject | null
  place: string | null
}) {
  const colors = useColors()
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        columnGap: spacing['space-2'],
      }}
    >
      <View
        style={{
          maxWidth: '100%',
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing['space-2'],
        }}
      >
        <ProjectDot color={project?.color ?? null} inbox={project === null} />
        <Text
          numberOfLines={2}
          style={{
            flexShrink: 1,
            color: colors['muted-foreground'],
            fontSize: typography.label.size - 1,
            fontWeight: '500',
          }}
        >
          {project ? projectLabel(project) : listTitle('inbox')}
        </Text>
      </View>
      {place !== null && (
        <Text
          testID="series-place"
          style={{
            color: colors['muted-foreground'],
            fontSize: typography.label.size - 1,
            fontWeight: '500',
          }}
        >
          {'· ' + place}
        </Text>
      )}
    </View>
  )
})

/** Where a subtask belongs: its task, which opens with a tap, and the subtask itself. */
const ParentPath = observer(function ParentPath({
  parent,
  project,
  title,
  onOpen,
}: {
  parent: TaskParent
  project: TaskProject | null
  title: string
  onOpen: () => void
}) {
  const colors = useColors()
  const text = { fontSize: 13, lineHeight: 18, fontWeight: '500' } as const
  return (
    <View
      style={{
        marginVertical: -spacing['space-2'],
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        columnGap: 6,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={'Задача: ' + parent.title}
        accessibilityHint="Открывает детали задачи"
        testID="open-parent"
        onPress={onOpen}
        style={({ pressed }) => ({
          maxWidth: '100%',
          minHeight: touchTarget,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <ProjectDot color={project?.color ?? null} inbox={project === null} />
        <Text style={[text, { flexShrink: 1, color: colors['muted-foreground'] }]}>
          {parent.title}
        </Text>
        <ChevronRight size={12} color={colors['muted-foreground']} />
      </Pressable>
      <Text style={[text, { flexShrink: 1, color: colors.foreground }]}>{title}</Text>
    </View>
  )
})

/** Where the task is: its project, or for a subtask its task. */
export const PlaceField = observer(function PlaceField({ sheet }: FieldProps) {
  const { parent, occurrence, today } = sheet
  const { project, title } = occurrence.task
  if (!parent) return <ProjectLine project={project} place={seriesPlaceLabel(occurrence, today)} />
  return (
    <ParentPath
      parent={parent}
      project={project}
      title={title}
      onOpen={() => void sheet.close(() => sheet.owner.openParent(parent))}
    />
  )
})

/** The schedule and the project that cannot be changed here, and why. */
const ReadOnlyFields = observer(function ReadOnlyFields({
  schedule,
  project,
  reason,
}: {
  schedule: string
  project: TaskProject | null
  reason: string
}) {
  const colors = useColors()
  const text = { fontSize: typography.label.size - 1, lineHeight: typography.label.lineHeight }
  const field = (Icon: LucideIcon, label: string, value: string, dot?: ReactNode) => (
    <View
      accessible
      accessibilityLabel={label + ': ' + value}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
    >
      <Icon size={dimensions['icon-small']} color={colors['muted-foreground']} />
      <Text style={[text, { flexGrow: 1, color: colors['muted-foreground'] }]}>{label}</Text>
      {dot}
      <Text style={[text, { flexShrink: 1, color: colors.foreground, fontWeight: '500' }]}>
        {value}
      </Text>
    </View>
  )
  return (
    <View
      style={{
        gap: 7,
        paddingVertical: 10,
        paddingHorizontal: spacing['space-3'],
        borderRadius: 9,
        backgroundColor: colors.secondary + '80',
      }}
    >
      {field(CalendarDays, 'Расписание', schedule)}
      {field(
        Folder,
        'Проект',
        project ? projectLabel(project) : listTitle('inbox'),
        <ProjectDot color={project?.color ?? null} inbox={project === null} />,
      )}
      <Text style={{ color: colors['muted-foreground'], fontSize: typography.caption.size }}>
        {reason}
      </Text>
    </View>
  )
})

/** The day, the time and the repeat of the task in words. */
const scheduleOf = ({ occurrence, today }: TaskSheet) => {
  const { plannedTime, scheduledOn: day, series } = occurrence
  return scheduleChipLabel(plannedTime, { day, today, series })
}

/** The schedule and the project of a subtask, or of a task of an archived project. */
export const FixedFields = observer(function FixedFields({ sheet }: FieldProps) {
  const { occurrence, isArchived } = sheet
  const repeat = repeatOf(occurrence)
  return (
    <ReadOnlyFields
      schedule={scheduleOf(sheet) + (repeat ? ' · ' + repeatLabel(repeat.kind) : '')}
      project={occurrence.task.project}
      reason={
        isArchived
          ? 'Восстановите проект, чтобы изменить задачу.'
          : 'Проект и расписание задаёт родитель.'
      }
    />
  )
})

/**
 * The title of a task that takes no changes, a deleted one `muted`. What the user typed over it
 * before another device took the task away is told apart under it, with why.
 */
const FixedTitle = ({
  title,
  muted,
  typed,
  reason,
}: {
  title: string
  muted: boolean
  typed: string | null
  reason: string | null
}) => {
  const colors = useColors()
  return (
    <View style={{ gap: spacing['space-2'] }}>
      <Text style={[titleFont, { color: colors.foreground, opacity: muted ? 0.5 : 1 }]}>
        {title}
      </Text>
      {typed !== null && (
        <>
          {reason !== null && <Alert>{reason}</Alert>}
          <Text style={{ color: colors.foreground }}>{'Не сохранено: ' + typed}</Text>
        </>
      )}
    </View>
  )
}

/** The space between the title and the outline that shows its focus. */
const outlineOffset = 4

/** The title in the details: text until the user taps it, several lines high if it is long. */
const TitleField = observer(function TitleField({
  label,
  sheet,
  disabled,
}: {
  label: string
  sheet: TaskSheet
  disabled: boolean
}) {
  const { title: edit, titleField } = sheet
  const colors = useColors()
  const [focused, setFocused] = useState(false)
  const leaving = useLeftField(() => void edit.save())
  return (
    <View style={{ gap: spacing['space-2'] }}>
      <View
        style={{
          margin: -outlineOffset - 1,
          padding: outlineOffset,
          borderWidth: 1,
          borderRadius: 6,
          borderColor: edit.problem ? colors.destructive : focused ? colors.ring : 'transparent',
        }}
      >
        <Input
          ref={titleField}
          accessibilityLabel={label}
          accessibilityHint={edit.problem ?? undefined}
          testID="details-title"
          multiline
          scrollEnabled={false}
          editable={!disabled}
          value={edit.text}
          onChangeText={(text) => {
            edit.type(text)
            leaving.typed()
          }}
          // «Готово» instead of a new line: a title is one line, however long.
          returnKeyType={returnKey('done', focused)}
          submitBehavior="blurAndSubmit"
          onSubmitEditing={() => void edit.save()}
          onFocus={() => {
            setFocused(true)
            leaving.entered()
          }}
          onBlur={() => {
            setFocused(false)
            leaving.left()
          }}
          style={{
            ...titleFont,
            padding: 0,
            color: colors.foreground,
            // On iOS a one-line field that reuses this view would keep the line height.
            lineHeight: Platform.OS === 'ios' ? undefined : titleFont.lineHeight,
            textAlignVertical: 'top',
          }}
        />
      </View>
      {edit.problem !== null && <Alert>{edit.problem}</Alert>}
    </View>
  )
})

/** The title of the task, which can be typed over while the task takes changes. */
export const TitlePart = observer(function TitlePart({ sheet }: FieldProps) {
  const { blocked, title } = sheet
  if (blocked === null)
    return (
      // What is typed while the task goes away would be lost.
      <TitleField
        label={sheet.parent ? 'Название подзадачи' : 'Название задачи'}
        sheet={sheet}
        disabled={sheet.isRefused || sheet.remove.isRunning}
      />
    )
  return (
    <FixedTitle
      title={sheet.occurrence.task.title}
      muted={sheet.isDeleted}
      reason={blocked}
      typed={title.isUnsaved ? title.text : null}
    />
  )
})

export const ScheduleField = observer(function ScheduleField({ sheet }: FieldProps) {
  return (
    <ScheduleChip
      label={scheduleOf(sheet)}
      repeat={repeatOf(sheet.occurrence)}
      onPress={sheet.openSchedule}
    />
  )
})

/** «Расписание» while it is open over the details. */
export const OpenSchedule = observer(function OpenSchedule({ sheet }: FieldProps) {
  if (!sheet.isScheduling || sheet.blocked !== null) return null
  const { scheduledOn: day, plannedTime, series, ended } = sheet.occurrence
  return (
    <ScheduleSheet
      schedule={{ day, plannedTime, repeat: repeatOf(sheet.occurrence) }}
      revisions={sheet.scheduleRevisions}
      series={series}
      ended={ended}
      today={sheet.today}
      save={sheet.saveSchedule}
      onClose={sheet.closeSchedule}
    />
  )
})

export const PriorityField = observer(function PriorityField({ sheet }: FieldProps) {
  return (
    <PriorityPicker
      priority={sheet.occurrence.task.priority}
      disabled={sheet.isRefused}
      onOpen={sheet.leaveFields}
      onChange={(value) => void sheet.priority.run(value)}
    />
  )
})

export const ProjectField = observer(function ProjectField({ sheet }: FieldProps) {
  return (
    <ProjectPicker
      value={sheet.occurrence.task.projectId}
      projects={sheet.space.stores.projects.data ?? []}
      disabled={sheet.isRefused}
      onOpen={sheet.leaveFields}
      onChange={sheet.moveToProject}
    />
  )
})

export const SubtasksPart = observer(function SubtasksPart({ sheet }: FieldProps) {
  const { opened, subtask, commands, occurrence } = sheet
  const items = opened.subtasks.map(({ id, task, completed, delivery }) => ({
    ...{ id, title: task.title, completed, delivery },
  }))
  const failedOn = commands.complete.failed?.args[0]
  return (
    <SubtasksField
      items={items}
      progress={progressOf(items)}
      field={sheet.subtaskField}
      text={subtask.text}
      problem={subtask.problem}
      disabled={sheet.isRefused || sheet.remove.isRunning}
      blocked={sheet.blocked}
      note={newSubtaskNote(occurrence, sheet.today)}
      onOpen={sheet.openChild}
      onMark={(id, completed) => void commands.complete.run(id, completed)}
      failure={items.some(({ id }) => id === failedOn) ? markFailed : null}
      onChange={subtask.change}
      onAdd={() => void subtask.add()}
    />
  )
})

export const LabelsPart = observer(function LabelsPart({ sheet }: FieldProps) {
  return (
    <LabelsField
      value={sheet.occurrence.task.labels}
      picker={sheet.picker}
      disabled={sheet.isRefused || sheet.remove.isRunning}
      blocked={sheet.blocked}
      onOpen={sheet.leaveFields}
    />
  )
})

export const NotePart = observer(function NotePart({
  sheet,
  editor,
}: FieldProps & { editor: NoteEditor }) {
  const { note, blocked } = sheet
  if (blocked !== null && note.note === '') return null
  const isBlocked = blocked !== null
  return (
    <NoteField
      editor={editor}
      text={note.note}
      status={note.isTold && !(isBlocked && note.status === 'saved') ? note.status : null}
      problem={isBlocked && note.status === 'failed' ? blocked : note.problem}
      readOnly={isBlocked || sheet.isRefused || sheet.remove.isRunning}
      onRetry={isBlocked || note.problem !== null ? null : () => void note.save()}
    />
  )
})

export const ToolsPart = observer(function ToolsPart({ sheet }: FieldProps) {
  const { details, blocked } = sheet
  if (!details || blocked !== null) return null
  const { pomodoroPlan: basedOn } = details.revisions
  return (
    <TaskTools
      title={sheet.occurrence.task.title}
      plan={details.pomodoroPlan}
      parentPlan={details.parentPlan}
      subtask={sheet.parent !== null}
      disabled={sheet.isRefused || sheet.remove.isRunning}
      onOpen={sheet.leaveFields}
      onChange={(plan) => sheet.savePlan(plan, basedOn)}
    />
  )
})

export const HistoryPart = observer(function HistoryPart({ sheet }: FieldProps) {
  const { space, taskId } = sheet
  return <FocusHistory owner={space.owner} task={taskId} opening={space.opening} />
})
