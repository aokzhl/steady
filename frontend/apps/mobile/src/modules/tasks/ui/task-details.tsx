import type {
  TaskDetails as Details,
  TaskLabel,
  TaskOccurrence,
  TaskParent,
  TaskProject,
} from '@steady/task-sync'
import { awaitsChoice, deliveryNote } from '@steady/task-sync/delivery-note'
import { repeatLabel } from '@steady/task-sync/recurrence'
import { isOfWeek, newSubtaskNote, repeatOf } from '@steady/task-sync/series'
import { refusalOf } from '@steady/task-sync/task-refusal'
import { projectLabel } from '@steady/task-sync/project'
import { isArchived, isDeleted, listTitle } from '@steady/task-sync/task-list'
import { progressOf, restoreProblem } from '@steady/task-sync/subtask'
import { titleProblem } from '@steady/task-sync/task-title'
import { isSessionAt, isSessionOf, sessionTitle } from '@steady/task-sync/time-session'
import { moveOf } from '@steady/task-sync/task-schedule'
import { scheduleChipLabel, seriesPlaceLabel } from '@steady/task-sync/task-row'
import CalendarDays from 'lucide-react-native/icons/calendar-days'
import Check from 'lucide-react-native/icons/check'
import ChevronRight from 'lucide-react-native/icons/chevron-right'
import Folder from 'lucide-react-native/icons/folder'
import RotateCcw from 'lucide-react-native/icons/rotate-ccw'
import SkipForward from 'lucide-react-native/icons/skip-forward'
import Trash from 'lucide-react-native/icons/trash-2'
import Undo2 from 'lucide-react-native/icons/undo-2'
import type { LucideIcon } from 'lucide-react-native'
import { observer } from 'mobx-react-lite'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import {
  AccessibilityInfo,
  Alert as SystemDialog,
  Keyboard,
  Platform,
  Pressable,
  Text,
  View,
  type TextInputInstance,
} from 'react-native'
import { FocusHistory, FocusOver, TaskTools, ToolMenu, useFocus } from '@/modules/focus'
import { LabelsField, useLabelPicker } from '@/modules/labels'
import { ProjectDot, ProjectPicker } from '@/modules/projects'
import { useLeftField } from '@/shared/lib/left-field'
import { useMovingRows } from '@/shared/lib/moving-rows'
import { Action, type ActionProps } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { FittedRow } from '@/shared/ui/fitted-row'
import { IconButton } from '@/shared/ui/icon-button'
import { Input } from '@/shared/ui/input'
import { Sheet } from '@/shared/ui/sheet'
import { returnKey } from '@/shared/ui/text-field'
import { dimensions, spacing, touchTarget, typography, useColors } from '@/shared/ui/theme'
import { useNoteEditor } from '../model/note-editor'
import { useTypedSubtask } from '../model/subtasks'
import { useTaskChanges, useTaskDetails } from '../model/task-details'
import type { OpenSpace } from '../model/open-space'
import type { ScreenTasks } from '../model/screen-tasks'
import { useTaskLabels } from '../model/task-labels'
import { useTaskNote } from '../model/task-note'
import { titleWriteFailed, useTitleEdit } from '../model/title-edit'
import { NoteBar } from './note-bar'
import { NoteField } from './note-field'
import { PriorityPicker } from './priority'
import { ScheduleChip, ScheduleSheet } from './schedule-sheet'
import { SubtasksField } from './subtasks-field'

export const markFailed = 'Не удалось изменить отметку. Повторите попытку.'
export const skipFailed = 'Не удалось изменить пропуск. Повторите попытку.'
export const notRestored = 'Не удалось восстановить задачу. Повторите попытку.'
// Why nothing the user typed can be kept, as once another device took the task away.
const projectArchived = 'Проект задачи в архиве. Восстановите его, чтобы сохранить.'
const deletedElsewhere = (parent: TaskParent | null) =>
  parent === null
    ? 'Задача удалена на другом устройстве.'
    : parent.deletedAt === null
      ? 'Подзадача удалена на другом устройстве.'
      : `Задача «${parent.title}» удалена на другом устройстве.`

const skipBlocked = 'Пропустить неделю нельзя: идёт её сессия. Сначала нажмите «Стоп».'

const noLabels: readonly TaskLabel[] = []

type DetailsProps = {
  commands: Pick<ScreenTasks, 'complete' | 'skip' | 'restore'>
  space: OpenSpace
  today: string
  /** Keeps the details open wherever the task is listed, as the ones opened from its subtask. */
  held?: boolean
  onClose: () => void
  /** Goes on with the occurrence `next` where the lists have `from` no more, both by their ids. */
  onGoOn?: (from: string, next: string) => void
  /** Goes to the task of a subtask once its own details are closed. */
  onOpenParent: (parent: TaskParent) => void
  /** Goes on to `next`, another task, once these details are closed. */
  onLeave: (next: () => void) => void
}

/**
 * The details of the occurrence `id`: its title, schedule, priority, note, «Фокус ▾», the mark
 * and the deletion. They close with a task that left the list, unless what is typed is not kept
 * yet or it was moved to another day or project here. A deleted task can only be read and restored;
 * restored here, it stays open. One of an archived project can only be read. A subtask, which has the
 * project and the schedule of its task, opens over the details of that one or from the list.
 */
export const TaskDetails = observer(function TaskDetails({
  id,
  listed,
  ...props
}: DetailsProps & {
  id: string
  /** The task as the list shows it, until its details are read; null once it left the list. */
  listed: TaskOccurrence | null
}) {
  const details = useTaskDetails(props.space.owner, id, props.space.opening)
  const task = details === undefined ? listed : details
  const { onClose, held } = props
  // Held details wait until they are read: the list may not have come yet.
  const gone = task === null && !(held && details === undefined)
  useEffect(() => {
    if (gone) onClose()
  })
  return task && <OpenDetails {...props} task={task} listed={listed !== null} />
})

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
function ProjectLine({ project, place }: { project: TaskProject | null; place: string | null }) {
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
}

/** Where a subtask belongs: its task, which opens with a tap, and the subtask itself. */
function ParentPath({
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
}

/** The schedule and the project that cannot be changed here, and why. */
function ReadOnlyFields({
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
}

/**
 * The title of a task that takes no changes, a deleted one `muted`. What the user typed over it
 * before another device took the task away is told apart under it, with why.
 */
function FixedTitle({
  title,
  muted,
  typed,
  reason,
}: {
  title: string
  muted: boolean
  typed: string | null
  reason: string | null
}) {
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
function TitleField({
  ref,
  label,
  edit,
  disabled,
}: {
  ref: React.Ref<TextInputInstance>
  label: string
  edit: ReturnType<typeof useTitleEdit>
  disabled: boolean
}) {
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
          ref={ref}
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
}

/** How far the changes of the task got, each note once. */
function DeliveryNotes({ deliveries }: { deliveries: Details['deliveries'] }) {
  const colors = useColors()
  const { title, priority, note, project, labels, schedule, recurrence } = deliveries
  const { pomodoro_plan: plan, completed, deleted } = deliveries
  const notes = new Map(
    [title, priority, note, project, labels, schedule, recurrence, plan, completed, deleted].map(
      (delivery) => [deliveryNote(delivery), delivery],
    ),
  )
  return [...notes].map(
    ([note, { state }]) =>
      note !== null && (
        <Text
          key={note}
          style={{
            color:
              state === 'rejected' || state === 'conflict'
                ? colors.destructive
                : colors['muted-foreground'],
            fontSize: typography.label.size,
            lineHeight: typography.label.lineHeight,
          }}
        >
          {note}
        </Text>
      ),
  )
}

/** «Пропущено» of a week in the place of «Выполнить». */
function SkippedMark({ icon, room }: { icon: boolean; room: 'narrow' | 'least' }) {
  const colors = useColors()
  return (
    <View
      accessible
      accessibilityLabel="Пропущено"
      testID="skipped"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing['space-2'],
        paddingHorizontal: spacing[room === 'narrow' ? 'space-2' : 'space-1'],
      }}
    >
      {icon && <SkipForward size={dimensions['icon-small']} color={colors['muted-foreground']} />}
      <Text style={{ color: colors['muted-foreground'], fontSize: typography.body.size + 1 }}>
        Пропущено
      </Text>
    </View>
  )
}

const OpenDetails = observer(function OpenDetails({
  space,
  task,
  listed,
  today,
  commands,
  held = false,
  onClose,
  onGoOn,
  onOpenParent,
  onLeave,
}: DetailsProps & { task: TaskOccurrence | Details; listed: boolean }) {
  const colors = useColors()
  const { complete, skip, restore } = commands
  const { projects } = space.stores
  const [scheduling, setScheduling] = useState(false)
  /** The subtask whose details are open over these, by its id. */
  const [childId, setChildId] = useState<string | null>(null)
  /** «Удалить задачу» comes to the place of «Удалить подзадачу» as the details of a subtask close. */
  const buttons = useMovingRows()
  const field = useRef<TextInputInstance>(null)
  const subtaskField = useRef<TextInputInstance>(null)
  /**
   * The user restored or moved the task here, or opened its subtask once it left the list, so it
   * stays open wherever it is listed now.
   */
  const [kept, setKept] = useState(held)
  /** Where the tools of this task open. */
  const place = useId()
  const { session, ...focus } = useFocus()
  const configuring = focus.configuring?.place === place
  const { rename, saveSchedule, priority, project, plan, remove, discard } = useTaskChanges(
    space.owner,
    task,
    {
      onDeleted() {
        onClose()
        space.tellDeleted(task)
      },
      onDiscarded: () => space.forget(task.taskId),
    },
  )
  const parent = task.parent ?? null
  const deleted = isDeleted(task)
  const archived = isArchived(task)
  /** Why the task takes no changes; null when it does. */
  const blocked = deleted ? deletedElsewhere(parent) : archived ? projectArchived : null
  const details = 'deliveries' in task ? task : null
  const deliveries = details?.deliveries ?? null
  /** The same by the time what is typed was tried to be written. */
  const blockedNow = useRef(blocked)
  useEffect(() => {
    blockedNow.current = blocked
  }, [blocked])
  const subtask = useTypedSubtask(space.subtaskTitles, task.taskId)
  const children = details?.children ?? []
  const opened = children.find(({ id }) => id === childId) ?? null
  const edit = useTitleEdit(task.title, details?.revisions.title, blocked, rename)
  const note = useTaskNote(space.owner, task.taskId, details)
  const editor = useNoteEditor(note)
  const labels = useTaskLabels(space.owner, task.taskId, task.labels ?? noLabels)
  const picker = useLabelPicker((label, assigned) => {
    // The list of a label loses the task without it, and its details stay.
    setKept(true)
    labels.set(label, assigned)
  })
  // Focus refused the task itself, so its title, note and priority stay and only this device has it.
  const refused = deliveries !== null && awaitsChoice(deliveries.title)
  const failedChange = projects.problem
  const day = task.scheduledOn ?? null
  const minutes = task.plannedTime ?? null
  const series = task.series ?? null
  const repeat = repeatOf(task)
  const skipped = task.skipped ?? false
  const isWeek = isOfWeek(task)
  /** The week has the session, or a subtask of it: it is not skipped until «Стоп». */
  const working = isWeek && !skipped && isSessionAt(session, task.id)

  useEffect(() => {
    const unsaved =
      edit.unsaved ||
      editor.editing ||
      note.status !== 'saved' ||
      picker.unsaved !== null ||
      subtask.unsaved
    const over = scheduling || picker.isOpen || childId !== null || configuring
    if (!listed && !unsaved && !kept && !over) onClose()
  })
  // «Расписание» of such a task is gone for good, also once it takes changes again.
  if (blocked !== null && scheduling) setScheduling(false)
  if (blocked !== null && picker.isOpen) picker.interrupt()
  const { leave } = editor
  useEffect(() => {
    // Another device took the task away: its note can only be read.
    if (blocked !== null) void leave()
  })

  /** Skips the week or takes the skip back; the details stay to tell it, wherever the week is listed. */
  function changeSkip() {
    leaveFields()
    setKept(true)
    // «Вернуть» comes to the place of «Пропустить», and the other way round.
    void buttons.run(() =>
      skip.run(task.id, !skipped).then((done) => {
        if (done)
          AccessibilityInfo.announceForAccessibilityWithOptions(
            skipped ? 'Пропуск снят' : 'Пропущено',
            { queue: true },
          )
        return done !== null
      }),
    )
  }

  /** Another control of the details is used, so the user is done with the title and the note. */
  function leaveFields() {
    void edit.save()
    void leave()
    Keyboard.dismiss()
  }

  /**
   * Deletes the task once its typed title and note are kept; one that cannot be, or was typed on
   * meanwhile, is left to the user.
   */
  async function moveToDeleted({ stopSession = false } = {}) {
    if (!(await leave())) return
    if ((await edit.save()) !== null) return field.current?.focus()
    // Its field tells why the subtask could not be added.
    if (!(await subtask.add())) return
    if ((await note.save()) && !edit.isUnsavedNow()) remove.mutate({ stopSession })
  }

  /** The session of the task, or of a subtask of it, stops with the task, so the user is asked first. */
  function askToStop(title: string) {
    SystemDialog.alert(
      `Остановить сессию и удалить ${parent ? 'подзадачу' : 'задачу'}?`,
      `Идёт сессия: ${title}. Учтённое время сохранится в истории фокуса.`,
      [
        { text: 'Отмена', style: 'cancel' },
        {
          text: 'Остановить и удалить',
          style: 'destructive',
          onPress: () => void moveToDeleted({ stopSession: true }),
        },
      ],
      { cancelable: true },
    )
  }

  /** A task only this device has cannot be brought back, so the user is asked first. */
  function askToDiscard() {
    SystemDialog.alert(
      `Удалить ${parent ? 'подзадачу' : 'задачу'} с этого устройства?`,
      'Сервер её не принял, восстановить будет нельзя.',
      [
        { text: 'Отмена', style: 'cancel' },
        { text: 'Удалить', style: 'destructive', onPress: () => discard.mutate() },
      ],
      { cancelable: true },
    )
  }

  /**
   * Brings a deleted task back, and with `project` also its project from the archive, then keeps
   * what was typed before; true once they are restored.
   */
  async function bringBack({ project = false } = {}) {
    setKept(true)
    // The sheet tells about what could not be restored.
    if (parent !== null && parent.deletedAt !== null && !(await restore.run(parent.taskId)))
      return false
    // Without a deletion of its own the subtask is back with its task, and this changes nothing.
    if (deleted && !(await restore.run(task.taskId))) return false
    if (project && archived && !(await space.restoreProject(task.project!.id))) return false
    await edit.save()
    await note.save()
    await subtask.add()
    return true
  }

  /** Leaving what was typed for a task another device took away. */
  function askAboutBlocked(title: string, reason: string, discard: () => void) {
    SystemDialog.alert(
      title,
      reason,
      [
        { text: 'Отмена', style: 'cancel' },
        {
          text: 'Не сохранять',
          style: 'destructive',
          onPress() {
            discard()
            void close()
          },
        },
        {
          text: archived ? 'Восстановить проект' : 'Восстановить',
          onPress: () =>
            void bringBack({ project: true }).then((back) => (back ? close() : undefined)),
        },
      ],
      { cancelable: true },
    )
  }

  /**
   * Closes the details once the typed title, note and subtask are kept or given up, then goes on to
   * `next`. They stay open for what the user typed while these were being written.
   */
  async function close(next: () => void = onClose) {
    if (!(await leave()))
      return askToGiveUp(
        'Заметка не сохранена',
        'Не удалось получить заметку из редактора. Повторите попытку.',
        () => {
          editor.abandon()
          note.discard()
        },
        null,
      )
    const problem = await edit.save()
    if (problem !== null && problem === blockedNow.current)
      return askAboutBlocked('Название не сохранено', problem, edit.discard)
    if (problem !== null)
      return askToGiveUp(
        'Название не сохранено',
        problem,
        edit.discard,
        // The same invalid title would fail again: the user corrects it first.
        problem === titleWriteFailed ? null : () => field.current?.focus(),
      )
    if (!(await note.save())) {
      const reason = blockedNow.current
      if (reason !== null) return askAboutBlocked('Заметка не сохранена', reason, note.discard)
      const wrong = note.problemNow()
      return askToGiveUp(
        'Заметка не сохранена',
        wrong ?? 'Не удалось сохранить заметку. Повторите попытку.',
        note.discard,
        wrong === null ? null : () => editor.begin(),
      )
    }
    if (!(await subtask.add())) {
      const reason = blockedNow.current
      if (reason !== null) return askAboutBlocked('Подзадача не добавлена', reason, subtask.discard)
      return askToGiveUp(
        'Подзадача не добавлена',
        subtask.problemNow() ?? '',
        subtask.discard,
        titleProblem(subtask.text) === null ? null : () => subtaskField.current?.focus(),
      )
    }
    if (!edit.isUnsavedNow() && note.isSavedNow()) next()
  }

  /** Asks about what could not be kept: to give it up and close, or to try again or `correct` it. */
  function askToGiveUp(
    title: string,
    problem: string,
    discard: () => void,
    correct: (() => void) | null,
  ) {
    SystemDialog.alert(
      title,
      problem,
      [
        {
          text: 'Отменить правку',
          style: 'destructive',
          onPress() {
            discard()
            void close()
          },
        },
        { text: 'Повторить', onPress: () => (correct ? correct() : void close()) },
      ],
      { cancelable: true },
    )
  }

  const noteField = details && (blocked === null || note.note !== '') && (
    <NoteField
      editor={editor}
      text={note.note}
      status={note.told && !(blocked !== null && note.status === 'saved') ? note.status : null}
      problem={blocked !== null && note.status === 'failed' ? blocked : note.problem}
      readOnly={blocked !== null || refused || remove.isPending}
      onRetry={blocked !== null || note.problem !== null ? null : () => void note.save()}
    />
  )
  const labelsField = (
    <LabelsField
      value={labels.labels}
      picker={picker}
      disabled={refused || remove.isPending}
      blocked={blocked}
      onOpen={leaveFields}
    />
  )
  /** Whose mark could not be changed, by its id: this task or a subtask of it. */
  const markFailedOn = complete.failed?.args[0] ?? null
  /** Until the user can choose between the local and Focus's mark, or skip, it stays. */
  const markFixed = awaitsChoice(deliveries?.completed ?? task.delivery)
  const completeButton = ({
    room = 'normal',
    icons = true,
  }: { room?: ActionProps['room']; icons?: boolean } = {}) => (
    <Action
      label={task.completed ? 'Выполнено' : 'Выполнить'}
      variant="text"
      centered
      room={room}
      testID="complete-task"
      {...(icons ? { icon: Check } : {})}
      disabled={markFixed}
      onPress={() => {
        leaveFields()
        void complete.run(task.id, !task.completed)
      }}
    />
  )
  const toolMenu = (variant: 'compact' | 'details') => (
    <ToolMenu
      title={task.title}
      occurrence={task.id}
      variant={variant}
      place={place}
      onLeave={(next) => void close(() => onLeave(next))}
    />
  )
  const deleteButton = (
    <IconButton
      label={parent ? 'Удалить подзадачу' : 'Удалить задачу'}
      icon={Trash}
      subtle
      iconSize={dimensions['icon-small']}
      testID="delete-task"
      disabled={remove.isPending || discard.isPending}
      onPress={() => {
        if (!buttons.still()) return
        if (refused) askToDiscard()
        else if (session && isSessionOf(session, task.taskId)) askToStop(sessionTitle(session))
        else void moveToDeleted()
      }}
    />
  )
  /** What to do first before a deleted subtask can come back. */
  const notRestorable = deleted ? restoreProblem({ parent }) : null
  return (
    <Sheet
      title="Детали задачи"
      onClose={() => close()}
      onBack={() => void close()}
      fit={blocked !== null || parent !== null}
      // The details of a subtask over these show it instead.
      {...(childId === null ? { notice: space.notice } : {})}
      testID={parent ? 'child-details' : 'task-details'}
      keyboardBar={editor.bar && <NoteBar editor={editor} />}
      footer={
        notRestorable !== null ? null : deleted ? (
          <Action
            label="Восстановить"
            icon={RotateCcw}
            testID="restore-details"
            disabled={restore.isRunning}
            onPress={() => void bringBack()}
          />
        ) : archived ? null : (
          <>
            {isWeek ? (
              // Without this it would take two lines on a narrow phone.
              <FittedRow
                levels={2}
                contentKey={skipped ? 'skipped' : task.completed ? 'completed' : 'open'}
                end={deleteButton}
              >
                {(level) => {
                  const room = level === 0 ? 'narrow' : 'least'
                  const icons = level < 2
                  return (
                    <>
                      {toolMenu('compact')}
                      {skipped ? (
                        <SkippedMark icon={icons} room={room} />
                      ) : (
                        completeButton({ room, icons })
                      )}
                      {!task.completed && (
                        <Action
                          label={skipped ? 'Вернуть' : 'Пропустить'}
                          accessibilityLabel={skipped ? 'Вернуть пропущенную неделю' : 'Пропустить'}
                          variant="text"
                          centered
                          room={room}
                          testID="skip-task"
                          {...(icons ? { icon: skipped ? Undo2 : SkipForward } : {})}
                          disabled={markFixed || working}
                          accessibilityHint={working ? skipBlocked : undefined}
                          onPress={changeSkip}
                        />
                      )}
                    </>
                  )
                }}
              </FittedRow>
            ) : (
              <>
                {toolMenu('details')}
                {completeButton()}
                <View style={{ marginLeft: 'auto' }}>{deleteButton}</View>
              </>
            )}
            {working && (
              <Text
                testID="skip-blocked"
                style={{
                  width: '100%',
                  color: colors['muted-foreground'],
                  fontSize: typography.caption.size,
                  lineHeight: typography.caption.lineHeight,
                }}
              >
                {skipBlocked}
              </Text>
            )}
          </>
        )
      }
    >
      {parent ? (
        <ParentPath
          parent={parent}
          project={task.project ?? null}
          title={task.title}
          onOpen={() => void close(() => onOpenParent(parent))}
        />
      ) : (
        <ProjectLine project={task.project ?? null} place={seriesPlaceLabel(task, today)} />
      )}
      {blocked !== null ? (
        <FixedTitle
          title={edit.unsaved ? task.title : edit.text}
          muted={deleted}
          reason={blocked}
          typed={edit.unsaved ? edit.text : null}
        />
      ) : (
        // What is typed while the task goes away would be lost.
        <TitleField
          ref={field}
          label={parent ? 'Название подзадачи' : 'Название задачи'}
          edit={edit}
          disabled={refused || remove.isPending}
        />
      )}
      {notRestorable !== null && (
        <Text style={{ color: colors['muted-foreground'], fontSize: typography.label.size }}>
          {notRestorable}
        </Text>
      )}
      {(archived || parent) && !deleted && (
        <ReadOnlyFields
          schedule={
            scheduleChipLabel(minutes, { day, today, series }) +
            (repeat ? ' · ' + repeatLabel(repeat.kind) : '')
          }
          project={task.project ?? null}
          reason={
            archived
              ? 'Восстановите проект, чтобы изменить задачу.'
              : 'Проект и расписание задаёт родитель.'
          }
        />
      )}
      {blocked === null && !parent && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing['space-2'] }}>
          <ScheduleChip
            label={scheduleChipLabel(minutes, { day, today, series })}
            repeat={repeat}
            onPress={() => {
              leaveFields()
              setScheduling(true)
            }}
          />
          <PriorityPicker
            priority={task.priority ?? null}
            disabled={refused}
            onOpen={leaveFields}
            onChange={(value) => priority.mutate(value)}
          />
        </View>
      )}
      {blocked === null && !parent && (
        <ProjectPicker
          value={task.project?.id ?? null}
          projects={projects.data ?? []}
          disabled={refused}
          onOpen={leaveFields}
          onChange={(value) => {
            // The list of the previous project loses the task, and its details stay.
            setKept(true)
            project.mutate(value)
          }}
        />
      )}
      {details && !parent && (
        <SubtasksField
          items={children}
          progress={progressOf(children)}
          field={subtaskField}
          text={subtask.text}
          problem={subtask.problem}
          disabled={refused || remove.isPending}
          blocked={blocked}
          note={newSubtaskNote(task, today)}
          onOpen={(id) => {
            leaveFields()
            // Only something not kept yet holds such details, and they would close with the subtask.
            if (!listed) setKept(true)
            setChildId(id)
          }}
          onMark={(id, completed) => void complete.run(id, completed)}
          failure={children.some(({ id }) => id === markFailedOn) ? markFailed : null}
          onChange={subtask.change}
          onAdd={() => void subtask.add()}
        />
      )}
      {/* The mockups draw the labels of a subtask over its note. */}
      {parent ? labelsField : noteField}
      {parent ? noteField : labelsField}
      {details && blocked === null && (
        <TaskTools
          title={task.title}
          plan={details.pomodoroPlan}
          parentPlan={details.parentPlan}
          subtask={parent !== null}
          disabled={refused || remove.isPending}
          onOpen={leaveFields}
          onChange={(value) => plan.mutateAsync({ value, basedOn: details.revisions.pomodoroPlan })}
        />
      )}
      {plan.isError && <Alert>Не удалось изменить параметры помодоро. Повторите попытку.</Alert>}
      <FocusHistory owner={space.owner} task={task.taskId} opening={space.opening} />
      {deliveries && <DeliveryNotes deliveries={deliveries} />}
      {priority.isError && <Alert>Не удалось изменить приоритет. Повторите попытку.</Alert>}
      {project.isError && <Alert>Не удалось изменить проект. Повторите попытку.</Alert>}
      {labels.failed && <Alert>Не удалось изменить метки. Повторите попытку.</Alert>}
      {markFailedOn === task.id && <Alert>{markFailed}</Alert>}
      {skip.failed?.args[0] === task.id && <Alert>{skip.failed.refusal ?? skipFailed}</Alert>}
      {(refused ? discard : remove).isError && !deleted && (
        <Alert>
          {refusalOf((refused ? discard : remove).error) ??
            'Не удалось удалить задачу. Повторите попытку.'}
        </Alert>
      )}
      {restore.failed && [task.taskId, parent?.taskId].includes(restore.failed.args[0]) && (
        <Alert>{notRestored}</Alert>
      )}
      {archived && failedChange?.id === task.project?.id && <Alert>{failedChange!.text}</Alert>}
      {scheduling && blocked === null && (
        <ScheduleSheet
          schedule={{ day, plannedTime: minutes, repeat }}
          revisions={details?.revisions}
          series={series}
          ended={task.ended ?? null}
          today={today}
          save={async (schedule, basedOn) => {
            setKept(true)
            const { problem, next } = await saveSchedule(schedule, basedOn)
            if (next) onGoOn?.(task.id, next.id)
            const to = schedule.day
            // A one-off task that begins to repeat was not moved.
            const isMove = series !== null || !schedule.repeat
            // Another device may have moved it to the same day.
            if (problem === null && isMove && to !== day)
              space.tellMoved(moveOf(task, to), (next) => onGoOn?.(task.id, next.id))
            return problem
          }}
          onClose={() => {
            // «Удалить задачу» is under «Готово».
            buttons.moved()
            setScheduling(false)
          }}
        />
      )}
      <FocusOver place={place} />
      {childId !== null && (
        <TaskDetails
          key={childId}
          id={childId}
          listed={listed || kept ? opened : null}
          space={space}
          today={today}
          commands={commands}
          // Another subtask may be open by the time this one is deleted.
          onClose={() => {
            buttons.moved()
            setChildId((shown) => (shown === childId ? null : shown))
          }}
          onOpenParent={() => setChildId(null)}
          onLeave={(next) => {
            setChildId(null)
            void close(() => onLeave(next))
          }}
        />
      )}
    </Sheet>
  )
})
