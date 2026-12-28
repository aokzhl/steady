import ArrowUp from 'lucide-react-native/icons/arrow-up'
import CalendarDays from 'lucide-react-native/icons/calendar-days'
import Plus from 'lucide-react-native/icons/plus'
import type { TaskDraft } from '@steady/task-sync'
import { addToDayLabel } from '@steady/task-sync/calendar'
import { addDays, hasQuickAdd, quickAddDay } from '@steady/task-sync/task-list'
import { plannedFor } from '@steady/task-sync/series'
import { dayLabel, scheduleChipLabel } from '@steady/task-sync/task-row'
import { draftChildProblem, isEmptyDraft } from '@steady/task-sync/task-draft'
import { noteProblem } from '@steady/task-sync/task-note'
import { observer } from 'mobx-react-lite'
import { useEffect, useRef, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { Keyboard, View, type TextInputInstance } from 'react-native'
import { TaskTools } from '@/modules/focus'
import { LabelChips, LabelsField } from '@/modules/labels'
import { ProjectChip, ProjectPicker } from '@/modules/projects'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { Press } from '@/shared/ui/press'
import { Select } from '@/shared/ui/select'
import { Sheet } from '@/shared/ui/sheet'
import { TextField } from '@/shared/ui/text-field'
import {
  dimensions,
  floatingRadius,
  floatingSize,
  spacing,
  touchTarget,
  useColors,
} from '@/shared/ui/theme'
import { NewTaskStore, type NewTaskPlace, type OnAdded } from '../model/new-task'
import { useNoteEditor, type NoteEditor } from '../model/note-editor'
import type { OpenSpace } from '../model/open-space'
import { DraftSubtaskSheet } from './draft-subtask-sheet'
import { NoteBar } from './note-bar'
import { NoteField } from './note-field'
import { NotSaved } from './not-saved'
import { PriorityPicker } from './priority'
import { ScheduleChip, ScheduleSheet } from './schedule-sheet'
import { SubtasksField } from './subtasks-field'
import { useRestoredTasks, useTasks } from './tasks-provider'

const createFailed = 'Не удалось создать задачу. Повторите попытку.'

// The fields of the form. Each follows its own values: a change of one draws no other.

type FieldProps = { store: NewTaskStore }

/** One value of the form as the user changes it. */
const useField = <Name extends keyof TaskDraft>({ form }: NewTaskStore, name: Name) =>
  useWatch<TaskDraft, Name>({ control: form.control, name }) as TaskDraft[Name]

/** The labels by their ids, in order; one deleted meanwhile is none. */
const labelsOf = ({ space }: NewTaskStore, ids: readonly string[]) =>
  (space.stores.labels.data ?? []).filter(({ id }) => ids.includes(id))

/** The title, the same field in the row and in the full form, so that the keyboard stays. */
const TitleField = observer(function TitleField({
  store,
  field,
}: FieldProps & { field: React.Ref<TextInputInstance> }) {
  const title = useField(store, 'title')
  const { isFull, isCreating, create } = store
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing['space-2'] }}>
      <View style={{ flex: 1 }}>
        <TextField
          ref={field}
          label="Название"
          labelHidden
          borderless={!isFull}
          placeholder="Что нужно сделать?"
          value={title}
          error={store.titleProblem ?? undefined}
          onChangeText={store.type}
          editable={!isCreating}
          autoFocus
          returnKeyType="done"
          // In the form only «Создать задачу» creates the task.
          submitBehavior={isFull ? 'blurAndSubmit' : 'submit'}
          onSubmitEditing={isFull ? undefined : create}
          testID="new-task-title"
        />
      </View>
      {!isFull && <CreateButton disabled={title.trim() === '' || isCreating} onPress={create} />}
    </View>
  )
})

/** The day, the time and the repeat of the form with «Расписание» over it. */
const ScheduleField = observer(function ScheduleField({ store }: FieldProps) {
  const { today } = useTasks()
  const day = useField(store, 'day')
  const plannedTime = useField(store, 'plannedTime')
  const repeat = useField(store, 'repeat')
  const [scheduling, setScheduling] = useState(store.schedulesFirst)
  return (
    <>
      <ScheduleChip
        label={scheduleChipLabel(plannedTime, {
          ...plannedFor({ day, plannedTime, repeat }),
          today,
        })}
        repeat={repeat}
        disabled={store.isCreating}
        onPress={() => {
          store.leaveFields()
          setScheduling(true)
        }}
      />
      {scheduling && (
        <ScheduleSheet
          schedule={{ day, plannedTime, repeat }}
          today={today}
          save={async ({ day, plannedTime, repeat = null }) => {
            store.change({ day, plannedTime, repeat })
            return null
          }}
          onClose={() => setScheduling(false)}
        />
      )}
    </>
  )
})

const PriorityField = observer(function PriorityField({ store }: FieldProps) {
  return (
    <PriorityPicker
      priority={useField(store, 'priority')}
      disabled={store.isCreating}
      onOpen={store.leaveNote}
      onChange={(priority) => store.change({ priority })}
    />
  )
})

const ProjectField = observer(function ProjectField({ store }: FieldProps) {
  const project = useField(store, 'project')
  return (
    <ProjectPicker
      value={project}
      projects={store.space.stores.projects.data ?? []}
      problem={store.projectProblem(project)}
      disabled={store.isCreating}
      onOpen={store.leaveNote}
      onChange={(project) => store.change({ project })}
    />
  )
})

const SubtasksPart = observer(function SubtasksPart({ store }: FieldProps) {
  const children = useField(store, 'children')
  const typed = useField(store, 'newChild')
  return (
    <SubtasksField
      items={children.map((each) => ({
        ...{ id: each.id, title: each.title },
        problem: store.isChildWrong ? draftChildProblem(each) : null,
      }))}
      progress={children.length === 0 ? null : { done: 0, total: children.length }}
      field={store.subtaskField}
      text={typed}
      problem={store.childProblem(typed)}
      disabled={store.isCreating}
      onOpen={store.openChild}
      onChange={store.typeChild}
      onAdd={() => void store.addChild()}
    />
  )
})

const NotePart = observer(function NotePart({
  store,
  editor,
}: FieldProps & { editor: NoteEditor }) {
  const note = useField(store, 'note') ?? ''
  return (
    <NoteField
      editor={editor}
      text={note}
      // The draft is written with every change, in an instant; the form tells its failure below.
      status={note !== '' && !store.isUnsaved ? 'saved' : null}
      problem={store.isNoteWrong ? noteProblem(note) : null}
    />
  )
})

const LabelsPart = observer(function LabelsPart({ store }: FieldProps) {
  return (
    <LabelsField
      value={labelsOf(store, useField(store, 'labels'))}
      picker={store.picker}
      disabled={store.isCreating}
      onOpen={store.leaveFields}
    />
  )
})

const ToolsPart = observer(function ToolsPart({ store }: FieldProps) {
  return (
    <TaskTools
      titleNow={() => store.form.getValues('title')}
      plan={useField(store, 'pomodoroPlan') ?? null}
      disabled={store.isCreating}
      onOpen={store.leaveFields}
      onChange={async (pomodoroPlan) => store.change({ pomodoroPlan })}
    />
  )
})

/** Why the draft is not saved, not read, or gave no task. */
const FormProblems = observer(function FormProblems({ store }: FieldProps) {
  const { isFull } = store
  return (
    <>
      {isFull && store.isUnsaved && (
        <NotSaved testID="retry-draft" onRetry={() => void store.save()} />
      )}
      {(store.quick.isFailed || store.full.isFailed) && <Alert>{createFailed}</Alert>}
      {store.opening.isFailed && <Alert>Не удалось открыть черновик. Повторите попытку.</Alert>}
      {!isFull && <QuickProjectProblem store={store} />}
    </>
  )
})
const QuickProjectProblem = observer(function QuickProjectProblem({ store }: FieldProps) {
  const problem = store.projectProblem(useField(store, 'project'))
  return problem !== null && <Alert>{problem}</Alert>
})

/** The actions under the full form. */
const FormActions = observer(function FormActions({ store }: FieldProps) {
  const draft = useWatch({ control: store.form.control }) as TaskDraft
  return (
    <>
      <Action
        label="Удалить черновик"
        variant="quiet"
        testID="discard-draft"
        // There is no draft to delete while the form holds nothing but a day and a project.
        disabled={isEmptyDraft(draft) || store.isCreating}
        onPress={store.askToDiscard}
      />
      <View style={{ flex: 1 }} />
      <Action
        label="Создать задачу"
        testID="create-from-draft"
        disabled={draft.title.trim() === '' || store.isCreating}
        onPress={store.create}
      />
    </>
  )
})

/** In place of a day: the full form with its schedule. */
const anotherDay = 'another'

/** The day of a task added with its title only; «Другой день…» is chosen in the full form. */
const DayChip = observer(function DayChip({
  day,
  list,
  disabled,
  onChange,
  onAnother,
}: {
  day: string | null
  /** The day of the screen the task is added in. */
  list: string | null
  disabled: boolean
  onChange: (day: string | null) => void
  /** Null while there is a draft, which has a day of its own. */
  onAnother: (() => void) | null
}) {
  const colors = useColors()
  const { today } = useTasks()
  const icon = <CalendarDays size={dimensions['icon-small']} color={colors['muted-foreground']} />
  const days = new Set([today, addDays(today, 1), list, null])
  return (
    <Select
      chip
      label="День"
      hint="Открывает выбор дня"
      value={day}
      valueText={dayLabel(day, today)}
      icon={icon}
      choices={[
        ...[...days].map((value) => ({ value, label: dayLabel(value, today), icon })),
        ...(onAnother ? [{ value: anotherDay, label: 'Другой день…', icon }] : []),
      ]}
      menuWidth={208}
      disabled={disabled}
      testID="quick-day"
      onChange={(value) => (value === anotherDay ? onAnother?.() : onChange(value))}
    />
  )
})

/** The labels of a task added with its title only, first the one of its list; each can be taken away. */
const QuickLabels = observer(function QuickLabels({ store }: FieldProps) {
  const labels = useField(store, 'labels')
  if (labels.length === 0) return null
  return (
    <LabelChips
      labels={labelsOf(store, labels)}
      disabled={store.isCreating}
      onRemove={({ id }) => store.setLabel(id, false)}
    />
  )
})

/** What a task added with its title only gets besides it, and the way to the full form. */
const QuickRow = observer(function QuickRow({
  store,
  field,
}: FieldProps & { field: React.RefObject<TextInputInstance | null> }) {
  const { hasDraft, isCreating, place, space } = store
  const project = useField(store, 'project')
  return (
    <View
      style={{
        flexDirection: 'row',
        // The largest text takes more lines.
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: spacing['space-2'],
      }}
    >
      <DayChip
        day={useField(store, 'day')}
        list={place.day}
        disabled={isCreating}
        onChange={(day) => store.change({ day })}
        onAnother={
          hasDraft === false
            ? () => {
                Keyboard.dismiss()
                void store.openForm({ schedules: true })
              }
            : null
        }
      />
      <ProjectChip
        value={project}
        projects={space.stores.projects.data ?? []}
        problem={store.projectProblem(project)}
        disabled={isCreating}
        onChange={(project) => store.change({ project })}
      />
      {hasDraft !== null && (
        <View style={{ marginLeft: 'auto' }}>
          <Action
            // As short as «Подробнее»: the row must not get another line as the draft is found.
            label={hasDraft ? 'Черновик' : 'Подробнее'}
            accessibilityLabel={hasDraft ? 'Продолжить черновик' : 'Подробнее'}
            variant="text"
            room="narrow"
            testID="full-form"
            disabled={isCreating}
            onPress={() => {
              void store.openForm()
              // The keyboard stays for the title, which is the same field in both. A draft has more to
              // look at than the keyboard leaves room for.
              if (hasDraft) Keyboard.dismiss()
              else field.current?.focus()
            }}
          />
        </View>
      )}
    </View>
  )
})

/** The subtask of the draft that is open over the form. */
const OpenedChild = observer(function OpenedChild({ store }: FieldProps) {
  const children = useField(store, 'children')
  const parentPlan = useField(store, 'pomodoroPlan') ?? null
  const child = children.find(({ id }) => id === store.openedChild)
  if (!child) return null
  const { id } = child
  return (
    <DraftSubtaskSheet
      key={id}
      child={child}
      parentPlan={parentPlan}
      save={store.save}
      failed={store.isUnsaved}
      onChange={(change) => store.changeChild(id, () => change)}
      onSetLabel={(label, given) => store.setChildLabel(id, label, given)}
      onRemove={() => store.askToRemoveChild(child)}
      onClose={store.closeChild}
    />
  )
})

/**
 * «Новая задача». It opens as a row on the keyboard: a title and «Готово», which adds the task to the
 * day, the project and the label of its place; each can be changed there. «Подробнее» turns the same
 * sheet into the full form with all of it, and «Продолжить черновик» with the draft of the space,
 * which stays as it was left (M9 (#136)).
 */
const NewTaskSheet = observer(function NewTaskSheet({ store }: FieldProps) {
  // The form is of the store; it works once a component has it.
  useForm({ formControl: store.form.formControl })
  useEffect(() => store.start(), [store])
  const field = useRef<TextInputInstance>(null)
  const { isFull } = store
  const editor = useNoteEditor({
    note: useField(store, 'note') ?? '',
    change: (text) => store.change({ note: text === '' ? null : text }),
    save: store.save,
  })
  useEffect(() => store.attachEditor(editor))
  return (
    <Sheet
      title="Новая задача"
      onClose={store.close}
      onBack={() => void store.close()}
      fit
      bar={!isFull}
      typesFirst
      keyboardBar={editor.bar && <NoteBar editor={editor} />}
      footer={isFull && <FormActions store={store} />}
    >
      <TitleField store={store} field={field} />
      {isFull && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing['space-2'] }}>
          <ScheduleField store={store} />
          <PriorityField store={store} />
        </View>
      )}
      {isFull && <ProjectField store={store} />}
      {isFull && <SubtasksPart store={store} />}
      {isFull && <NotePart store={store} editor={editor} />}
      {isFull && <LabelsPart store={store} />}
      {isFull && <ToolsPart store={store} />}
      <FormProblems store={store} />
      {!isFull && <QuickLabels store={store} />}
      {!isFull && <QuickRow store={store} field={field} />}
      <OpenedChild store={store} />
    </Sheet>
  )
})

/** «Готово» beside the title: it adds the task. */
function CreateButton({ disabled, onPress }: { disabled: boolean; onPress: () => void }) {
  const colors = useColors()
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel="Готово"
      accessibilityState={{ disabled }}
      disabled={disabled}
      testID="create-task"
      onPress={onPress}
      style={({ pressed }) => ({
        width: touchTarget,
        height: touchTarget,
        marginVertical: spacing['space-1'] / 2,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: touchTarget / 2,
        backgroundColor: colors.primary,
        opacity: disabled ? 0.4 : pressed ? 0.75 : 1,
      })}
    >
      <ArrowUp size={dimensions['icon-control']} color={colors['primary-foreground']} />
    </Press>
  )
}

/**
 * «＋» in the bottom right corner of a list, which opens «Новая задача». «Выполненные», an
 * archived project and a file that cannot be read have none: a task could not be added there. A task
 * the list does not show opens the list of its project, «Входящие» without one.
 */
export const NewTask = observer(function NewTask() {
  const tasks = useRestoredTasks()
  if (!tasks?.space) return null
  const { list, today, space } = tasks
  return (
    <NewTaskButton
      space={space}
      place={{ list, day: quickAddDay(list, today) }}
      available={hasQuickAdd(list, space.project)}
      onAdded={space.showAdded}
    />
  )
})

/** «＋» of a day of the calendar: it puts the new task on that day, without a project. */
export const NewTaskOn = observer(function NewTaskOn({
  day,
  onAdded,
}: {
  day: string
  onAdded: OnAdded
}) {
  const { today, space } = useTasks()
  if (!space) return null
  return (
    <NewTaskButton
      space={space}
      place={{ list: 'inbox', day }}
      label={addToDayLabel(day, today)}
      onAdded={onAdded}
    />
  )
})

const NewTaskButton = observer(function NewTaskButton({
  space,
  place,
  label = 'Новая задача',
  available = true,
  onAdded,
}: {
  space: OpenSpace
  place: NewTaskPlace
  label?: string
  /** Whether the place takes a new task. */
  available?: boolean
  onAdded: OnAdded
}) {
  const colors = useColors()
  const [sheet, setSheet] = useState<NewTaskStore | null>(null)
  /** The title for the next sheet; another space starts the screen, and so this, anew. */
  const [setAside, keepAside] = useState('')
  /** Where to tell of the task by the time it is written. */
  const latest = useRef(onAdded)
  useEffect(() => {
    latest.current = onAdded
  })
  // A sheet already open keeps what the user typed.
  if (!sheet && (!available || space.isUnreadable)) return null
  return (
    <>
      <Press
        accessibilityRole="button"
        accessibilityLabel={label}
        testID="new-task"
        onPress={() => {
          const sheet: NewTaskStore = new NewTaskStore({
            ...{ space, place, onAdded: (...added) => latest.current(...added) },
            firstTitle: setAside,
            onSetAside: keepAside,
            // Another one may be open by the time a task of this one is written.
            onClose: () => setSheet((shown) => (shown === sheet ? null : shown)),
          })
          setSheet(sheet)
          keepAside('')
        }}
        style={({ pressed }) => ({
          width: floatingSize,
          height: floatingSize,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: floatingRadius,
          backgroundColor: colors.primary,
          opacity: pressed ? 0.85 : 1,
          boxShadow: `0 4px 20px ${colors['shadow-color']}AB`,
        })}
      >
        <Plus size={25} color={colors['primary-foreground']} />
      </Press>
      {sheet && <NewTaskSheet store={sheet} />}
    </>
  )
})
