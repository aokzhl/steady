import Plus from 'lucide-react-native/icons/plus'
import type { DraftChild, ProjectListItem, TaskDraft } from '@steady/task-sync'
import { chosenProjectProblem } from '@steady/task-sync/project'
import {
  hasQuickAdd,
  quickAddContext,
  quickAddLabels,
  quickAddProject,
} from '@steady/task-sync/task-list'
import { firstSource, newRule } from '@steady/task-sync/recurrence'
import { scheduleChipLabel } from '@steady/task-sync/task-row'
import { draftChildProblem } from '@steady/task-sync/task-draft'
import { repeatedParentProblem, seriesChildrenProblem } from '@steady/task-sync/task-refusal'
import { noteProblem } from '@steady/task-sync/task-note'
import { titleProblem } from '@steady/task-sync/task-title'
import { useRef, useState } from 'react'
import {
  Alert as SystemDialog,
  Keyboard,
  Pressable,
  Text,
  View,
  type TextInputInstance,
} from 'react-native'
import { LabelChips, LabelsField, useLabelPicker } from '@/modules/labels'
import { ProjectPicker } from '@/modules/projects'
import { showKeyboard } from '@/shared/lib/show-keyboard'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { Sheet } from '@/shared/ui/sheet'
import { TextField } from '@/shared/ui/text-field'
import { floatingRadius, floatingSize, spacing, typography, useColors } from '@/shared/ui/theme'
import { useNewTaskForm } from '../model/new-task'
import { useNoteEditor } from '../model/note-editor'
import { useCreateTask } from '../model/task-list'
import { DraftSubtaskSheet } from './draft-subtask-sheet'
import { NoteBar } from './note-bar'
import { NoteField } from './note-field'
import { NotSaved } from './not-saved'
import { PriorityPicker } from './priority'
import { ScheduleChip, ScheduleSheet } from './schedule-sheet'
import { SubtasksField } from './subtasks-field'
import { useRestoredTasks, useTasks, type Space } from './tasks-provider'

const createFailed = 'Не удалось создать задачу. Повторите попытку.'

/** What the chip tells of a draft: «Раз в неделю» takes only the week of its day (Q10 (#136)). */
function plannedFor({ day, plannedTime, repeat }: TaskDraft) {
  if (day === null || repeat?.kind !== 'weekly') return { day }
  const rule = newRule(day, repeat, plannedTime)
  return { day: null, series: { ...firstSource(rule)!, rule } }
}

/** The schedule, the priority and the project of the form, first those of the list. */
function DraftFields({
  draft,
  projects,
  projectProblem,
  disabled,
  onLeave,
  onChange,
}: {
  draft: TaskDraft
  projects: readonly ProjectListItem[]
  projectProblem: string | null
  disabled: boolean
  /** The user is done with the fields of the form. */
  onLeave: () => void
  onChange: (change: Partial<TaskDraft>) => void
}) {
  const { today } = useTasks()
  const [scheduling, setScheduling] = useState(false)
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
          onOpen={onLeave}
          onChange={(priority) => onChange({ priority })}
        />
      </View>
      <ProjectPicker
        value={draft.project}
        projects={projects}
        problem={projectProblem}
        disabled={disabled}
        onOpen={onLeave}
        onChange={(project) => onChange({ project })}
      />
      {scheduling && (
        <ScheduleSheet
          schedule={{ day: draft.day, plannedTime: draft.plannedTime, repeat: draft.repeat }}
          repeatProblem={
            draft.children.length > 0 || draft.newChild.trim() !== '' ? repeatedParentProblem : null
          }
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
}

/**
 * «Новая задача». It opens as the minimal sheet: a title and «Готово», which adds the task to the
 * day, the project and the label of the list; the label can be taken away. «Подробнее» turns the same
 * sheet into the full form with that title, and «Продолжить черновик» with the draft of the space,
 * which stays as it was left (M9 (#136)). A task the list does not show opens the list of its
 * project, «Входящие» without one.
 */
function NewTaskSheet({
  space,
  firstTitle,
  onSetAside,
  onClose,
}: {
  space: Space
  firstTitle: string
  /** The draft opened instead of the title typed before it, which the next sheet starts with. */
  onSetAside: (title: string) => void
  onClose: () => void
}) {
  const { list, today } = useTasks()
  const colors = useColors()
  const field = useRef<TextInputInstance>(null)
  const [title, setTitle] = useState(firstTitle)
  /** The labels of a task added with its title only, by their ids. */
  const [quickLabels, setQuickLabels] = useState<readonly string[]>(() => quickAddLabels(list))
  /** What to correct in the title the user tried to create a task with. */
  const [problem, setProblem] = useState<string | null>(null)
  const quick = useCreateTask(space.owner, list, today, space.showAdded)
  const form = useNewTaskForm(space.owner, list, today, (task) => {
    onClose()
    space.showAdded(task, { details: true })
  })
  const { draft } = form
  const picker = useLabelPicker(space.labels, ({ id }, assigned) => form.setLabel(id, assigned))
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
    (space.labels.all ?? []).filter(({ id }) => ids.includes(id))
  const projects = space.projects.all
  /** Another device may archive the chosen project; what is typed waits for another one. */
  const projectProblem =
    projects && chosenProjectProblem(draft ? draft.project : quickAddProject(list), projects)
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
    quick.mutate({ title, labels: quickLabels }, { onSuccess: onClose })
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
      `«${title.trim()}» с заметкой и метками будет удалена из черновика.`,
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
    SystemDialog.alert(
      'Удалить черновик?',
      'Название, расписание, приоритет, проект, подзадачи, метки и заметка новой задачи будут удалены.',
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
          },
        },
      ],
      { cancelable: true },
    )
  }

  return (
    <Sheet
      title="Новая задача"
      onClose={() => void close()}
      onBack={() => void close()}
      fit
      onShow={() => showKeyboard(field)}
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
      <TextField
        ref={field}
        label="Название"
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
      {draft && (
        <DraftFields
          draft={draft}
          projects={projects ?? []}
          projectProblem={projectProblem}
          disabled={creating}
          onLeave={leaveFields}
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
          full={draft.repeat ? seriesChildrenProblem : null}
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
      {draft && form.failed && <NotSaved testID="retry-draft" onRetry={() => void form.save()} />}
      {(quick.isError || form.create.isError) && <Alert>{createFailed}</Alert>}
      {form.unreadable && <Alert>Не удалось открыть черновик. Повторите попытку.</Alert>}
      {!draft && projectProblem !== null && <Alert>{projectProblem}</Alert>}
      {!draft && quickLabels.length > 0 && (
        <LabelChips
          labels={labelsOf(quickLabels)}
          disabled={creating}
          onRemove={({ id }) => setQuickLabels((labels) => labels.filter((label) => label !== id))}
        />
      )}
      {!draft && (
        <View
          style={{
            flexDirection: 'row',
            // «Продолжить черновик» leaves no room for the day of the task, which goes above it.
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: spacing['space-2'],
          }}
        >
          <Text
            style={{
              flexGrow: 1,
              paddingHorizontal: 2,
              color: colors['muted-foreground'],
              fontSize: typography.label.size,
            }}
          >
            {quickAddContext(list, today, space.project)}
          </Text>
          <View style={{ flexDirection: 'row', gap: spacing['space-2'] }}>
            {form.hasDraft !== null && (
              <Action
                label={form.hasDraft ? 'Продолжить черновик' : 'Подробнее'}
                variant="text"
                testID="full-form"
                disabled={creating}
                onPress={() => {
                  quick.reset()
                  form.open(
                    { title, labels: quickLabels },
                    { onSuccess: (stored) => stored && onSetAside(title) },
                  )
                  field.current?.focus()
                }}
              />
            )}
            <Action label="Готово" testID="create-task" disabled={!ready} onPress={create} />
          </View>
        </View>
      )}
      {child && (
        <DraftSubtaskSheet
          key={child.id}
          child={child}
          labels={space.labels}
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
}

/**
 * «＋» in the bottom right corner of a list, which opens «Новая задача». «Выполненные», an
 * archived project and a file that cannot be read have none: a task could not be added there.
 */
export function NewTask() {
  const tasks = useRestoredTasks()
  const colors = useColors()
  const [sheet, setSheet] = useState<{ firstTitle: string } | null>(null)
  /** The title for the next sheet; another space starts the screen, and so this, anew. */
  const [setAside, keepAside] = useState('')
  if (!tasks?.space) return null
  const { list, space } = tasks
  // A sheet already open keeps what the user typed.
  if (!sheet && (!hasQuickAdd(list, space.project) || space.unreadable)) return null
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Новая задача"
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
      </Pressable>
      {sheet && (
        <NewTaskSheet
          space={space}
          firstTitle={sheet.firstTitle}
          onSetAside={keepAside}
          onClose={() => setSheet(null)}
        />
      )}
    </>
  )
}
