import type { TaskDetails as Details, TaskListItem } from '@steady/task-sync'
import { awaitsChoice, deliveryNote } from '@steady/task-sync/delivery-note'
import { scheduleChipLabel } from '@steady/task-sync/task-row'
import Check from 'lucide-react-native/icons/check'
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
import { Sheet } from '@/shared/ui/sheet'
import { returnKey } from '@/shared/ui/text-field'
import { dimensions, spacing, typography, useColors } from '@/shared/ui/theme'
import { useTaskChanges, useTaskDetails } from '../model/task-details'
import type { useTaskList } from '../model/task-list'
import { titleWriteFailed, useTitleEdit } from '../model/title-edit'
import { PriorityPicker } from './priority'
import { ScheduleChip, ScheduleSheet } from './schedule-sheet'
import type { Space } from './tasks-provider'
import { ToolMenu } from './tool-menu'

export const markFailed = 'Не удалось изменить отметку. Повторите попытку.'

type DetailsProps = {
  space: Space
  today: string
  complete: ReturnType<typeof useTaskList>['complete']
  onClose: () => void
}

/**
 * The details of the occurrence `id`: its title, schedule, priority, «Фокус ▾» and the mark. They
 * close with a task that left the list, unless its typed title is not kept yet.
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
  const size = dimensions['detail-title'] + 2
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
            padding: 0,
            color: colors.foreground,
            fontSize: size,
            // On iOS a one-line field that reuses this view would keep the line height.
            lineHeight: Platform.OS === 'ios' ? undefined : size * 1.25,
            fontWeight: '700',
            letterSpacing: -0.8,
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
  const { title, priority, schedule, completed } = deliveries
  const notes = new Map(
    [title, priority, schedule, completed].map((delivery) => [deliveryNote(delivery), delivery]),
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
  onClose,
}: DetailsProps & { task: TaskListItem | Details; listed: boolean }) {
  const [scheduling, setScheduling] = useState(false)
  const field = useRef<TextInputInstance>(null)
  const { rename, saveTime, priority } = useTaskChanges(space.owner, task)
  const details = 'deliveries' in task ? task : null
  const deliveries = details?.deliveries ?? null
  const edit = useTitleEdit(task.title, details?.revisions.title, rename)
  // Focus refused the task itself, so its title and priority stay.
  const refused = deliveries !== null && awaitsChoice(deliveries.title)
  const day = task.scheduledOn ?? null
  const minutes = task.plannedTime ?? null

  useEffect(() => {
    if (!listed && !edit.unsaved) onClose()
  })

  /** Another control of the details is used, so the user is done with the title. */
  function leaveTitle() {
    void edit.save()
    Keyboard.dismiss()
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
    const invalid = problem !== titleWriteFailed
    SystemDialog.alert(
      'Название не сохранено',
      problem,
      [
        {
          text: 'Отменить правку',
          style: 'destructive',
          onPress() {
            edit.discard()
            onClose()
          },
        },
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
      footer={
        <>
          <ToolMenu title={task.title} variant="details" />
          <Action
            label={task.completed ? 'Выполнено' : 'Выполнить'}
            variant="text"
            icon={Check}
            // Until the user can choose between the local and Focus's mark, it stays.
            disabled={awaitsChoice(deliveries?.completed ?? task.delivery)}
            onPress={() => {
              leaveTitle()
              complete.mutate({ id: task.id, completed: !task.completed })
            }}
          />
        </>
      }
    >
      <TitleField ref={field} edit={edit} disabled={refused} />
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
      {deliveries && <DeliveryNotes deliveries={deliveries} />}
      {priority.isError && <Alert>Не удалось изменить приоритет. Повторите попытку.</Alert>}
      {complete.isError && <Alert>{markFailed}</Alert>}
      {scheduling && (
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
