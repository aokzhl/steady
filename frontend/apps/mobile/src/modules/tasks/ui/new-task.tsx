import ArrowUp from 'lucide-react-native/icons/arrow-up'
import CalendarDays from 'lucide-react-native/icons/calendar-days'
import Plus from 'lucide-react-native/icons/plus'
import type { DraftChild, ProjectListItem, TaskDraft, TaskOccurrence } from '@steady/task-sync'
import { addToDayLabel } from '@steady/task-sync/calendar'
import { chosenProjectProblem } from '@steady/task-sync/project'
import {
  addDays,
  hasQuickAdd,
  quickAddDay,
  quickAddLabels,
  quickAddProject,
} from '@steady/task-sync/task-list'
import { plannedFor } from '@steady/task-sync/series'
import { dayLabel, scheduleChipLabel } from '@steady/task-sync/task-row'
import { draftChildProblem } from '@steady/task-sync/task-draft'
import { noteProblem } from '@steady/task-sync/task-note'
import { titleProblem } from '@steady/task-sync/task-title'
import { observer } from 'mobx-react-lite'
import { useRef, useState } from 'react'
import { Alert as SystemDialog, Keyboard, View, type TextInputInstance } from 'react-native'
import { TaskTools } from '@/modules/focus'
import { LabelChips, LabelsField, useLabelPicker } from '@/modules/labels'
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
import { useNewTaskForm } from '../model/new-task'
import { useNoteEditor } from '../model/note-editor'
import type { OpenSpace } from '../model/open-space'
import { useCreateTask, type NewTaskPlace, type QuickTask } from '../model/create-task'
import { DraftSubtaskSheet } from './draft-subtask-sheet'
import { NoteBar } from './note-bar'
import { NoteField } from './note-field'
import { NotSaved } from './not-saved'
import { PriorityPicker } from './priority'
import { ScheduleChip, ScheduleSheet } from './schedule-sheet'
import { SubtasksField } from './subtasks-field'
import { useRestoredTasks, useTasks } from './tasks-provider'

const createFailed = 'Не удалось создать задачу. Повторите попытку.'

/** The schedule, the priority and the project of the form, first those of the list. */
const DraftFields = observer(function DraftFields({
  draft,
  projects,
  projectProblem,
  disabled,
  schedules,
  onLeave,
  onLeaveNote,
  onChange,
}: {
  draft: TaskDraft
  projects: readonly ProjectListItem[]
  projectProblem: string | null
  disabled: boolean
  /** The form opened for its schedule, which opens over it. */
  schedules: boolean
  /** The user is done with the fields of the form. */
  onLeave: () => void
  /** The user is done with the note; the keyboard of another field stays under a menu. */
  onLeaveNote: () => void
  onChange: (change: Partial<TaskDraft>) => void
}) {
  const { today } = useTasks()
  const [scheduling, setScheduling] = useState(schedules)
  return (
    <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing['space-2'] }}>
        <ScheduleChip
          label={scheduleChipLabel(draft.plannedTime, { ...plannedFor(draft), today })}
          repeat={draft.repeat}
          disabled={disabled}
          onPress={() => {
            onLeave()
            setScheduling(true)
          }}
        />
        <PriorityPicker
          priority={draft.priority}
          disabled={disabled}
          onOpen={onLeaveNote}
          onChange={(priority) => onChange({ priority })}
        />
      </View>
      <ProjectPicker
        value={draft.project}
        projects={projects}
        problem={projectProblem}
        disabled={disabled}
        onOpen={onLeaveNote}
        onChange={(project) => onChange({ project })}
      />
      {scheduling && (
        <ScheduleSheet
          schedule={{ day: draft.day, plannedTime: draft.plannedTime, repeat: draft.repeat }}
          today={today}
          save={async ({ day, plannedTime, repeat = null }) => {
            onChange({ day, plannedTime, repeat })
            return null
          }}
          onClose={() => setScheduling(false)}
        />
      )}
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

/**
 * «Новая задача». It opens as a row on the keyboard: a title and «Готово», which adds the task to the
 * day, the project and the label of `place`; each can be changed there. «Подробнее» turns the same
 * sheet into the full form with all of it, and «Продолжить черновик» with the draft of the space,
 * which stays as it was left (M9 (#136)).
 */
const NewTaskSheet = observer(function NewTaskSheet({
  space,
  place,
  firstTitle,
  onSetAside,
  onAdded,
  onClose,
}: {
  space: OpenSpace
  place: NewTaskPlace
  firstTitle: string
  /** The draft opened instead of the title typed before it, which the next sheet starts with. */
  onSetAside: (title: string) => void
  onAdded: OnAdded
  onClose: () => void
}) {
  const { today } = useTasks()
  const { list } = place
  const field = useRef<TextInputInstance>(null)
  const [title, setTitle] = useState(firstTitle)
  /** What a task added with its title only gets besides it. */
  const [quickTask, setQuickTask] = useState<QuickTask>(() => ({
    day: place.day,
    project: quickAddProject(list),
    labels: quickAddLabels(list),
  }))
  /** The full form is opened for a day its row does not offer. */
  const [schedules, setSchedules] = useState(false)
  /** What to correct in the title the user tried to create a task with. */
  const [problem, setProblem] = useState<string | null>(null)
  const quick = useCreateTask(space.owner, (task) => onAdded(task, { details: false }))
  const form = useNewTaskForm(space.owner, place, today, (task) => {
    onClose()
    onAdded(task, { details: true })
  })
  const { draft } = form
  const picker = useLabelPicker(({ id }, assigned) => form.setLabel(id, assigned))
  const note = draft?.note ?? ''
  const editor = useNoteEditor({
    note,
    change: (text) => form.change({ note: text === '' ? null : text }),
    save: form.save,
  })
  const subtaskField = useRef<TextInputInstance>(null)
  /** The subtask of the draft whose sheet is open, by its id there. */
  const [childId, setChildId] = useState<string | null>(null)
  const child = draft?.children.find(({ id }) => id === childId) ?? null
  /** Whether the user tried to create a task with a subtask to correct. */
  const [wrongChild, setWrongChild] = useState(false)
  /** What to correct in the note the user tried to create a task with. */
  const [wrongNote, setWrongNote] = useState(false)
  const typed = draft?.title ?? title
  /** The labels by their ids, in order; one deleted meanwhile is none. */
  const labelsOf = (ids: readonly string[]) =>
    (space.stores.labels.data ?? []).filter(({ id }) => ids.includes(id))
  const projects = space.stores.projects.data
  /** Another device may archive the chosen project; what is typed waits for another one. */
  const projectProblem = projects && chosenProjectProblem((draft ?? quickTask).project, projects)
  const creating = quick.isPending || form.create.isPending
  const ready = typed.trim() !== '' && !creating

  function type(text: string) {
    setProblem(null)
    if (draft) form.change({ title: text })
    else setTitle(text)
  }

  function create() {
    // A second press while the task is being written must not add it twice.
    if (!ready) return
    const invalid = titleProblem(typed)
    setProblem(invalid)
    if (invalid !== null || projectProblem !== null) return
    if (noteProblem(note) !== null) return setWrongNote(true)
    if (!draft) return createQuickly()
    if (!form.addChild()) return subtaskField.current?.focus()
    const wrong = draft.children.find((each) => draftChildProblem(each) !== null)
    if (wrong) {
      setWrongChild(true)
      return openChild(wrong.id)
    }
    form.create.mutate()
  }

  function createQuickly() {
    quick.mutate({ title, ...quickTask }, { onSuccess: onClose })
  }

  function openForm() {
    quick.reset()
    form.open({ title, ...quickTask }, { onSuccess: (stored) => stored && onSetAside(title) })
  }

  /** Closes the sheet once the draft is saved or the input that could not be is given up. */
  async function close() {
    if (draft === null || ((await editor.leave()) && (await form.save()))) return onClose()
    SystemDialog.alert(
      'Черновик не сохранён',
      'Не удалось записать последние изменения. Если закрыть форму без сохранения, они пропадут.',
      [
        { text: 'Не сохранять', style: 'destructive', onPress: onClose },
        { text: 'Повторить', onPress: () => void close() },
      ],
      { cancelable: true },
    )
  }

  /** Another control of the form is used, so the user is done with its fields. */
  function leaveFields() {
    // The editor of the note does not hear `Keyboard.dismiss`.
    void editor.leave()
    Keyboard.dismiss()
  }

  function openChild(id: string) {
    leaveFields()
    setChildId(id)
  }

  function askToRemoveChild({ id, title }: DraftChild) {
    SystemDialog.alert(
      'Удалить подзадачу?',
      `«${title.trim()}» со всем введённым будет удалена из черновика.`,
      [
        { text: 'Оставить', style: 'cancel' },
        {
          text: 'Удалить',
          style: 'destructive',
          onPress() {
            setChildId(null)
            form.removeChild(id)
          },
        },
      ],
      { cancelable: true },
    )
  }

  function askToDiscard() {
    // The keyboard would come back after the dialog, over a form that is closing.
    leaveFields()
    SystemDialog.alert(
      'Удалить черновик?',
      'Название, расписание, приоритет, проект, подзадачи, метки, параметры помодоро и заметка новой задачи будут удалены.',
      [
        { text: 'Оставить', style: 'cancel' },
        {
          text: 'Удалить',
          style: 'destructive',
          onPress() {
            setProblem(null)
            // An open note would come back with the next letter.
            editor.abandon()
            form.discard()
            void close()
          },
        },
      ],
      { cancelable: true },
    )
  }

  return (
    <Sheet
      title="Новая задача"
      onClose={close}
      onBack={() => void close()}
      fit
      bar={!draft}
      typesFirst
      keyboardBar={editor.bar && <NoteBar editor={editor} />}
      footer={
        draft && (
          <>
            <Action
              label="Удалить черновик"
              variant="quiet"
              testID="discard-draft"
              disabled={form.empty || creating}
              onPress={askToDiscard}
            />
            <View style={{ flex: 1 }} />
            <Action
              label="Создать задачу"
              testID="create-from-draft"
              disabled={!ready}
              onPress={create}
            />
          </>
        )
      }
    >
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing['space-2'] }}>
        <View style={{ flex: 1 }}>
          <TextField
            ref={field}
            label="Название"
            labelHidden
            borderless={!draft}
            placeholder="Что нужно сделать?"
            value={typed}
            error={problem ?? undefined}
            onChangeText={type}
            editable={!creating}
            autoFocus
            returnKeyType="done"
            // In the form only «Создать задачу» creates the task.
            submitBehavior={draft ? 'blurAndSubmit' : 'submit'}
            onSubmitEditing={draft ? undefined : create}
            testID="new-task-title"
          />
        </View>
        {!draft && <CreateButton disabled={!ready} onPress={create} />}
      </View>
      {draft && (
        <DraftFields
          draft={draft}
          projects={projects ?? []}
          projectProblem={projectProblem}
          disabled={creating}
          schedules={schedules}
          onLeave={leaveFields}
          onLeaveNote={() => {
            if (editor.editing) leaveFields()
          }}
          onChange={form.change}
        />
      )}
      {draft && (
        <SubtasksField
          items={draft.children.map((each) => ({
            id: each.id,
            title: each.title,
            problem: wrongChild ? draftChildProblem(each) : null,
          }))}
          progress={draft.children.length === 0 ? null : { done: 0, total: draft.children.length }}
          field={subtaskField}
          text={draft.newChild}
          problem={form.childProblem}
          disabled={creating}
          onOpen={openChild}
          onChange={form.typeChild}
          onAdd={form.addChild}
        />
      )}
      {draft && (
        <NoteField
          editor={editor}
          text={note}
          // The draft is written with every change, in an instant; the form tells its failure below.
          status={note !== '' && !form.failed ? 'saved' : null}
          problem={wrongNote ? noteProblem(note) : null}
        />
      )}
      {draft && (
        <LabelsField
          value={labelsOf(draft.labels)}
          picker={picker}
          disabled={creating}
          onOpen={leaveFields}
        />
      )}
      {draft && (
        <TaskTools
          title={draft.title}
          plan={draft.pomodoroPlan ?? null}
          disabled={creating}
          onOpen={leaveFields}
          onChange={async (pomodoroPlan) => form.change({ pomodoroPlan })}
        />
      )}
      {draft && form.failed && <NotSaved testID="retry-draft" onRetry={() => void form.save()} />}
      {(quick.isError || form.create.isError) && <Alert>{createFailed}</Alert>}
      {form.unreadable && <Alert>Не удалось открыть черновик. Повторите попытку.</Alert>}
      {!draft && projectProblem !== null && <Alert>{projectProblem}</Alert>}
      {!draft && quickTask.labels.length > 0 && (
        <LabelChips
          labels={labelsOf(quickTask.labels)}
          disabled={creating}
          onRemove={({ id }) =>
            setQuickTask((task) => ({
              ...task,
              labels: task.labels.filter((label) => label !== id),
            }))
          }
        />
      )}
      {!draft && (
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
            day={quickTask.day}
            list={place.day}
            disabled={creating}
            onChange={(day) => setQuickTask((task) => ({ ...task, day }))}
            onAnother={
              form.hasDraft === false
                ? () => {
                    Keyboard.dismiss()
                    setSchedules(true)
                    openForm()
                  }
                : null
            }
          />
          <ProjectChip
            value={quickTask.project}
            projects={projects ?? []}
            problem={projectProblem}
            disabled={creating}
            onChange={(project) => setQuickTask((task) => ({ ...task, project }))}
          />
          {form.hasDraft !== null && (
            <View style={{ marginLeft: 'auto' }}>
              <Action
                // As short as «Подробнее»: the row must not get another line as the draft is found.
                label={form.hasDraft ? 'Черновик' : 'Подробнее'}
                accessibilityLabel={form.hasDraft ? 'Продолжить черновик' : 'Подробнее'}
                variant="text"
                room="narrow"
                testID="full-form"
                disabled={creating}
                onPress={() => {
                  openForm()
                  // The keyboard stays for the title, which is the same field in both. A draft has more to
                  // look at than the keyboard leaves room for.
                  if (form.hasDraft) Keyboard.dismiss()
                  else field.current?.focus()
                }}
              />
            </View>
          )}
        </View>
      )}
      {child && (
        <DraftSubtaskSheet
          key={child.id}
          child={child}
          parentPlan={draft?.pomodoroPlan ?? null}
          save={form.save}
          failed={form.failed}
          onChange={(change) => form.changeChild(child.id, change)}
          onSetLabel={(label, given) => form.setChildLabel(child.id, label, given)}
          onRemove={() => askToRemoveChild(child)}
          onClose={() => setChildId(null)}
        />
      )}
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

/** Hears of a task just created; `details` asks to open them, as after the full form. */
type OnAdded = (task: TaskOccurrence, options: { details: boolean }) => void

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
  const [sheet, setSheet] = useState<{ firstTitle: string } | null>(null)
  /** The title for the next sheet; another space starts the screen, and so this, anew. */
  const [setAside, keepAside] = useState('')
  // A sheet already open keeps what the user typed.
  if (!sheet && (!available || space.isUnreadable)) return null
  return (
    <>
      <Press
        accessibilityRole="button"
        accessibilityLabel={label}
        testID="new-task"
        onPress={() => {
          setSheet({ firstTitle: setAside })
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
      {sheet && (
        <NewTaskSheet
          space={space}
          place={place}
          firstTitle={sheet.firstTitle}
          onSetAside={keepAside}
          onAdded={onAdded}
          onClose={() => setSheet(null)}
        />
      )}
    </>
  )
})
