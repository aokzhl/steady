import type {
  TaskDetails as Details,
  TaskLabel,
  TaskListItem,
  TaskProject,
} from '@steady/task-sync'
import { awaitsChoice, deliveryNote } from '@steady/task-sync/delivery-note'
import { projectLabel } from '@steady/task-sync/project'
import { isArchived, isDeleted, listTitle } from '@steady/task-sync/task-list'
import { scheduleChipLabel } from '@steady/task-sync/task-row'
import CalendarDays from 'lucide-react-native/icons/calendar-days'
import Check from 'lucide-react-native/icons/check'
import Folder from 'lucide-react-native/icons/folder'
import RotateCcw from 'lucide-react-native/icons/rotate-ccw'
import Trash from 'lucide-react-native/icons/trash-2'
import type { LucideIcon } from 'lucide-react-native'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Alert as SystemDialog,
  Keyboard,
  Platform,
  Text,
  TextInput,
  View,
  type TextInputInstance,
} from 'react-native'
import { LabelsField, useLabelPicker } from '@/modules/labels'
import { ProjectDot, ProjectPicker } from '@/modules/projects'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { IconButton } from '@/shared/ui/icon-button'
import { Sheet } from '@/shared/ui/sheet'
import { returnKey } from '@/shared/ui/text-field'
import { dimensions, spacing, typography, useColors } from '@/shared/ui/theme'
import { useNoteEditor } from '../model/note-editor'
import { useTaskChanges, useTaskDetails } from '../model/task-details'
import type { useTaskList } from '../model/task-list'
import { useTaskLabels } from '../model/task-labels'
import { useTaskNote } from '../model/task-note'
import { titleWriteFailed, useTitleEdit } from '../model/title-edit'
import { NoteBar } from './note-bar'
import { NoteField } from './note-field'
import { PriorityPicker } from './priority'
import { ScheduleChip, ScheduleSheet } from './schedule-sheet'
import type { Space } from './tasks-provider'
import { ToolMenu } from './tool-menu'

export const markFailed = 'Не удалось изменить отметку. Повторите попытку.'
export const notRestored = 'Не удалось восстановить задачу. Повторите попытку.'
// Why nothing the user typed can be kept, as once another device took the task away.
const taskDeleted = 'Задача удалена на другом устройстве.'
const projectArchived = 'Проект задачи в архиве. Восстановите его, чтобы сохранить.'

const noLabels: readonly TaskLabel[] = []

type DetailsProps = {
  space: Space
  today: string
  complete: ReturnType<typeof useTaskList>['complete']
  restore: ReturnType<typeof useTaskList>['restore']
  onClose: () => void
}

/**
 * The details of the occurrence `id`: its title, schedule, priority, note, «Фокус ▾», the mark
 * and the deletion. They close with a task that left the list, unless what is typed is not kept
 * yet or it was moved to another day or project here. A deleted task can only be read and restored;
 * restored here, it stays open. One of an archived project can only be read.
 */
export function TaskDetails({
  id,
  listed,
  ...props
}: DetailsProps & {
  id: string
  /** The task as the list shows it, until its details are read; null once it left the list. */
  listed: TaskListItem | null
}) {
  const details = useTaskDetails(props.space.owner, id, props.space.opening)
  const task = details === undefined ? listed : details
  const { onClose } = props
  const gone = task === null
  useEffect(() => {
    if (gone) onClose()
  })
  return task && <OpenDetails {...props} task={task} listed={listed !== null} />
}

const titleSize = dimensions['detail-title'] + 2
const titleFont = {
  fontSize: titleSize,
  lineHeight: titleSize * 1.25,
  fontWeight: '700',
  letterSpacing: -0.8,
} as const

/** The project of the task above its title; «Входящие» without one. */
function ProjectLine({ project }: { project: TaskProject | null }) {
  const colors = useColors()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing['space-2'] }}>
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
  )
}

/** The schedule and the project of a task of an archived project, which can only be read. */
function ReadOnlyFields({ schedule, project }: { schedule: string; project: TaskProject }) {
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
      {field(Folder, 'Проект', projectLabel(project), <ProjectDot color={project.color} />)}
      <Text style={{ color: colors['muted-foreground'], fontSize: typography.caption.size }}>
        Восстановите проект, чтобы изменить задачу.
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
  edit,
  disabled,
}: {
  ref: React.Ref<TextInputInstance>
  edit: ReturnType<typeof useTitleEdit>
  disabled: boolean
}) {
  const colors = useColors()
  const [focused, setFocused] = useState(false)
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
        <TextInput
          ref={ref}
          accessibilityLabel="Название задачи"
          accessibilityHint={edit.problem ?? undefined}
          testID="details-title"
          multiline
          scrollEnabled={false}
          editable={!disabled}
          value={edit.text}
          onChangeText={edit.type}
          // «Готово» instead of a new line: a title is one line, however long.
          returnKeyType={returnKey('done', focused)}
          submitBehavior="blurAndSubmit"
          onSubmitEditing={() => void edit.save()}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false)
            void edit.save()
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
  const { title, priority, note, project, labels, schedule, completed, deleted } = deliveries
  const notes = new Map(
    [title, priority, note, project, labels, schedule, completed, deleted].map((delivery) => [
      deliveryNote(delivery),
      delivery,
    ]),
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

function OpenDetails({
  space,
  task,
  listed,
  today,
  complete,
  restore,
  onClose,
}: DetailsProps & { task: TaskListItem | Details; listed: boolean }) {
  const [scheduling, setScheduling] = useState(false)
  const field = useRef<TextInputInstance>(null)
  /** The user restored or moved the task here, so it stays open wherever it is listed now. */
  const [kept, setKept] = useState(false)
  const { rename, saveSchedule, priority, project, remove, discard } = useTaskChanges(
    space.owner,
    task,
    () => {
      onClose()
      space.tellDeleted(task)
    },
  )
  const deleted = isDeleted(task)
  const archived = isArchived(task)
  /** Why the task takes no changes; null when it does. */
  const blocked = deleted ? taskDeleted : archived ? projectArchived : null
  const details = 'deliveries' in task ? task : null
  const deliveries = details?.deliveries ?? null
  const edit = useTitleEdit(task.title, details?.revisions.title, blocked, rename)
  const note = useTaskNote(space.owner, task.taskId, details)
  const editor = useNoteEditor(note)
  const labels = useTaskLabels(space.owner, task.taskId, task.labels ?? noLabels)
  const picker = useLabelPicker(space.labels, (label, assigned) => {
    // The list of a label loses the task without it, and its details stay.
    setKept(true)
    labels.set(label, assigned)
  })
  // Focus refused the task itself, so its title, note and priority stay and only this device has it.
  const refused = deliveries !== null && awaitsChoice(deliveries.title)
  const failedChange = space.projects.problem
  const day = task.scheduledOn ?? null
  const minutes = task.plannedTime ?? null

  useEffect(() => {
    const unsaved =
      edit.unsaved || editor.editing || note.status !== 'saved' || picker.unsaved !== null
    if (!listed && !unsaved && !kept && !scheduling && !picker.open) onClose()
  })
  // «Расписание» of such a task is gone for good, also once it takes changes again.
  if (blocked !== null && scheduling) setScheduling(false)
  if (blocked !== null && picker.open) picker.interrupt()
  const { leave } = editor
  useEffect(() => {
    // Another device took the task away: its note can only be read.
    if (blocked !== null) void leave()
  })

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
  async function moveToDeleted() {
    if (!(await leave())) return
    if ((await edit.save()) !== null) return field.current?.focus()
    if ((await note.save()) && !edit.isUnsavedNow()) remove.mutate()
  }

  /** A task only this device has cannot be brought back, so the user is asked first. */
  function askToDiscard() {
    SystemDialog.alert(
      'Удалить задачу с этого устройства?',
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
    try {
      if (deleted) await restore.mutateAsync(task.taskId)
    } catch {
      // The sheet tells about it.
      return false
    }
    if (project && archived && !(await space.projects.restore(task.project!.id))) return false
    await edit.save()
    await note.save()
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
   * Closes the details once the typed title and note are kept or given up. They stay open for what
   * the user typed while these were being written.
   */
  async function close() {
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
    if (problem === taskDeleted || problem === projectArchived)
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
      if (blocked !== null) return askAboutBlocked('Заметка не сохранена', blocked, note.discard)
      const wrong = note.problemNow()
      return askToGiveUp(
        'Заметка не сохранена',
        wrong ?? 'Не удалось сохранить заметку. Повторите попытку.',
        note.discard,
        wrong === null ? null : () => editor.begin(),
      )
    }
    if (!edit.isUnsavedNow() && note.isSavedNow()) onClose()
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

  return (
    <Sheet
      title="Детали задачи"
      onClose={() => void close()}
      onBack={() => void close()}
      fit={blocked !== null}
      notice={space.notice}
      testID="task-details"
      keyboardBar={editor.bar && <NoteBar editor={editor} />}
      footer={
        deleted ? (
          <Action
            label="Восстановить"
            icon={RotateCcw}
            testID="restore-details"
            disabled={restore.isPending}
            onPress={() => void bringBack()}
          />
        ) : archived ? null : (
          <>
            <ToolMenu title={task.title} variant="details" />
            <Action
              label={task.completed ? 'Выполнено' : 'Выполнить'}
              variant="text"
              centered
              testID="complete-task"
              icon={Check}
              // Until the user can choose between the local and Focus's mark, it stays.
              disabled={awaitsChoice(deliveries?.completed ?? task.delivery)}
              onPress={() => {
                leaveFields()
                complete.mutate({ id: task.id, completed: !task.completed })
              }}
            />
            <View style={{ marginLeft: 'auto' }}>
              <IconButton
                label="Удалить задачу"
                icon={Trash}
                subtle
                iconSize={dimensions['icon-small']}
                testID="delete-task"
                disabled={remove.isPending || discard.isPending}
                onPress={() => (refused ? askToDiscard() : void moveToDeleted())}
              />
            </View>
          </>
        )
      }
    >
      <ProjectLine project={task.project ?? null} />
      {blocked !== null ? (
        <FixedTitle
          title={edit.unsaved ? task.title : edit.text}
          muted={deleted}
          reason={blocked}
          typed={edit.unsaved ? edit.text : null}
        />
      ) : (
        // What is typed while the task goes away would be lost.
        <TitleField ref={field} edit={edit} disabled={refused || remove.isPending} />
      )}
      {archived && !deleted && task.project && (
        <ReadOnlyFields
          schedule={scheduleChipLabel(minutes, { day, today })}
          project={task.project}
        />
      )}
      {blocked === null && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing['space-2'] }}>
          <ScheduleChip
            label={scheduleChipLabel(minutes, { day, today })}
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
      {blocked === null && (
        <ProjectPicker
          value={task.project?.id ?? null}
          projects={space.projects.all ?? []}
          disabled={refused}
          onOpen={leaveFields}
          onChange={(value) => {
            // The list of the previous project loses the task, and its details stay.
            setKept(true)
            project.mutate(value)
          }}
        />
      )}
      {details && (blocked === null || note.note !== '') && (
        <NoteField
          editor={editor}
          text={note.note}
          status={note.told && !(blocked !== null && note.status === 'saved') ? note.status : null}
          problem={blocked !== null && note.status === 'failed' ? blocked : note.problem}
          readOnly={blocked !== null || refused || remove.isPending}
          onRetry={blocked !== null || note.problem !== null ? null : () => void note.save()}
        />
      )}
      <LabelsField
        value={labels.labels}
        picker={picker}
        disabled={refused || remove.isPending}
        blocked={blocked}
        onOpen={leaveFields}
      />
      {deliveries && <DeliveryNotes deliveries={deliveries} />}
      {priority.isError && <Alert>Не удалось изменить приоритет. Повторите попытку.</Alert>}
      {project.isError && <Alert>Не удалось изменить проект. Повторите попытку.</Alert>}
      {labels.failed && <Alert>Не удалось изменить метки. Повторите попытку.</Alert>}
      {complete.isError && <Alert>{markFailed}</Alert>}
      {(refused ? discard : remove).isError && !deleted && (
        <Alert>Не удалось удалить задачу. Повторите попытку.</Alert>
      )}
      {restore.isError && restore.variables === task.taskId && <Alert>{notRestored}</Alert>}
      {archived && failedChange?.project === task.project?.id && (
        <Alert>{failedChange!.text}</Alert>
      )}
      {scheduling && blocked === null && (
        <ScheduleSheet
          schedule={{ day, plannedTime: minutes }}
          revision={details?.revisions.schedule}
          today={today}
          save={(schedule, basedOn) => {
            setKept(true)
            return saveSchedule(schedule, basedOn)
          }}
          onClose={() => setScheduling(false)}
        />
      )}
    </Sheet>
  )
}
