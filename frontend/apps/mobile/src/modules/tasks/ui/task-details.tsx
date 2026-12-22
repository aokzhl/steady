import type { TaskDetails as Details, TaskListItem } from '@steady/task-sync'
import { awaitsChoice, deliveryNote } from '@steady/task-sync/delivery-note'
import { isDeleted } from '@steady/task-sync/task-list'
import { scheduleChipLabel } from '@steady/task-sync/task-row'
import Check from 'lucide-react-native/icons/check'
import RotateCcw from 'lucide-react-native/icons/rotate-ccw'
import Trash from 'lucide-react-native/icons/trash-2'
import { useEffect, useRef, useState } from 'react'
import {
  Alert as SystemDialog,
  Keyboard,
  Platform,
  Text,
  TextInput,
  View,
  type TextInputInstance,
} from 'react-native'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { IconButton } from '@/shared/ui/icon-button'
import { Sheet } from '@/shared/ui/sheet'
import { returnKey } from '@/shared/ui/text-field'
import { dimensions, spacing, typography, useColors } from '@/shared/ui/theme'
import { useTaskChanges, useTaskDetails } from '../model/task-details'
import type { useTaskList } from '../model/task-list'
import { titleTaskDeleted, titleWriteFailed, useTitleEdit } from '../model/title-edit'
import { PriorityPicker } from './priority'
import { ScheduleChip, ScheduleSheet } from './schedule-sheet'
import type { Space } from './tasks-provider'
import { ToolMenu } from './tool-menu'

export const markFailed = 'Не удалось изменить отметку. Повторите попытку.'
export const notRestored = 'Не удалось восстановить задачу. Повторите попытку.'

type DetailsProps = {
  space: Space
  today: string
  complete: ReturnType<typeof useTaskList>['complete']
  restore: ReturnType<typeof useTaskList>['restore']
  onClose: () => void
}

/**
 * The details of the occurrence `id`: its title, schedule, priority, «Фокус ▾», the mark
 * and the deletion. They close with a task that left the list, unless its typed title is not kept
 * yet. A deleted task can only be read and restored; restored here, it stays open.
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

/**
 * The title of a deleted task, which cannot be changed. What the user typed over it before another
 * device deleted the task is told apart under it.
 */
function DeletedTitle({ title, typed }: { title: string; typed: string | null }) {
  const colors = useColors()
  return (
    <View style={{ gap: spacing['space-2'] }}>
      <Text style={[titleFont, { color: colors.foreground, opacity: 0.5 }]}>{title}</Text>
      {typed !== null && (
        <>
          <Alert>{titleTaskDeleted}</Alert>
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
  const { title, priority, schedule, completed, deleted } = deliveries
  const notes = new Map(
    [title, priority, schedule, completed, deleted].map((delivery) => [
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
  /** The user restored the task here, so it stays open wherever it is listed now. */
  const [restored, setRestored] = useState(false)
  const { rename, saveTime, priority, remove, discard } = useTaskChanges(space.owner, task, () => {
    onClose()
    space.tellDeleted(task)
  })
  const deleted = isDeleted(task)
  const details = 'deliveries' in task ? task : null
  const deliveries = details?.deliveries ?? null
  const edit = useTitleEdit(task.title, details?.revisions.title, deleted, rename)
  // Focus refused the task itself, so its title and priority stay and only this device has it.
  const refused = deliveries !== null && awaitsChoice(deliveries.title)
  const day = task.scheduledOn ?? null
  const minutes = task.plannedTime ?? null

  useEffect(() => {
    if (!listed && !edit.unsaved && !restored) onClose()
  })

  /** Another control of the details is used, so the user is done with the title. */
  function leaveTitle() {
    void edit.save()
    Keyboard.dismiss()
  }

  /**
   * Deletes the task once its typed title is kept; one that cannot be, or was typed on meanwhile,
   * is left to the user.
   */
  async function moveToDeleted() {
    if ((await edit.save()) !== null) return field.current?.focus()
    if (!edit.isUnsavedNow()) remove.mutate()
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

  /** Brings the task back with the title typed before it was deleted; true once it is restored. */
  async function bringBack() {
    setRestored(true)
    try {
      await restore.mutateAsync(task.taskId)
    } catch {
      // The sheet tells about it.
      return false
    }
    await edit.save()
    return true
  }

  /** Leaving the title typed for a task another device deleted. */
  function askAboutDeleted() {
    SystemDialog.alert(
      'Название не сохранено',
      titleTaskDeleted,
      [
        { text: 'Отмена', style: 'cancel' },
        { text: 'Не сохранять', style: 'destructive', onPress: giveUpTitle },
        {
          text: 'Восстановить',
          onPress: () => void bringBack().then((back) => (back ? close() : undefined)),
        },
      ],
      { cancelable: true },
    )
  }

  function giveUpTitle() {
    edit.discard()
    onClose()
  }

  /**
   * Closes the details once the typed title is kept or given up. They stay open for what the user
   * typed while the title was being written.
   */
  async function close() {
    const problem = await edit.save()
    if (problem === null) {
      if (!edit.isUnsavedNow()) onClose()
      return
    }
    if (problem === titleTaskDeleted) return askAboutDeleted()
    const invalid = problem !== titleWriteFailed
    SystemDialog.alert(
      'Название не сохранено',
      problem,
      [
        { text: 'Отменить правку', style: 'destructive', onPress: giveUpTitle },
        // The same invalid title would fail again: the user corrects it first.
        { text: 'Повторить', onPress: () => (invalid ? field.current?.focus() : void close()) },
      ],
      { cancelable: true },
    )
  }

  return (
    <Sheet
      title="Детали задачи"
      onClose={() => void close()}
      onBack={() => void close()}
      fit={deleted}
      notice={space.notice}
      testID="task-details"
      footer={
        deleted ? (
          <Action
            label="Восстановить"
            icon={RotateCcw}
            testID="restore-details"
            disabled={restore.isPending}
            onPress={() => void bringBack()}
          />
        ) : (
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
                leaveTitle()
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
      {deleted ? (
        <DeletedTitle
          title={edit.unsaved ? task.title : edit.text}
          typed={edit.unsaved ? edit.text : null}
        />
      ) : (
        // What is typed while the task goes away would be lost.
        <TitleField ref={field} edit={edit} disabled={refused || remove.isPending} />
      )}
      {!deleted && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing['space-2'] }}>
          <ScheduleChip
            label={scheduleChipLabel(minutes, { day, today })}
            onPress={() => {
              leaveTitle()
              setScheduling(true)
            }}
          />
          <PriorityPicker
            priority={task.priority ?? null}
            disabled={refused}
            onOpen={leaveTitle}
            onChange={(value) => priority.mutate(value)}
          />
        </View>
      )}
      {deliveries && <DeliveryNotes deliveries={deliveries} />}
      {priority.isError && <Alert>Не удалось изменить приоритет. Повторите попытку.</Alert>}
      {complete.isError && <Alert>{markFailed}</Alert>}
      {(refused ? discard : remove).isError && !deleted && (
        <Alert>Не удалось удалить задачу. Повторите попытку.</Alert>
      )}
      {restore.isError && restore.variables === task.taskId && <Alert>{notRestored}</Alert>}
      {scheduling && !deleted && (
        <ScheduleSheet
          minutes={minutes}
          undated={day === null}
          save={saveTime}
          onClose={() => setScheduling(false)}
        />
      )}
    </Sheet>
  )
}
