import { Command, type Project } from '@steady/stores'
import type { DraftChild, ListContext, TaskDraft, TaskOccurrence } from '@steady/task-sync'
import { createDraftKeeper } from '@steady/task-sync/draft-keeper'
import { chosenProjectProblem } from '@steady/task-sync/project'
import {
  draftChildProblem,
  newChildProblem,
  newDraft,
  withTypedChild,
} from '@steady/task-sync/task-draft'
import { noteProblem } from '@steady/task-sync/task-note'
import { titleProblem } from '@steady/task-sync/task-title'
import { randomUUID } from 'expo-crypto'
import { makeObservable, observable, observableRef, runInAction } from 'mobx'
import { Alert as SystemDialog, Keyboard, type TextInputInstance } from 'react-native'
import { createFormControl } from 'react-hook-form'
import { LabelPicker } from '@/modules/labels'
import type { PhoneStore } from '@/modules/space'
import { tasksFor } from '@/modules/task-space'
import type { NoteEditor } from '@/modules/task-note'
import { followed } from '@/shared/lib/followed'

/** What a new task needs of the open space. */
export type NewTaskSpace = {
  readonly owner: string
  readonly stores: PhoneStore
  /** The project whose list is open; null for another list and until it is known. */
  readonly project: Project | null
  /** The file could not be opened or read, so nothing can be written either. */
  readonly isUnreadable: boolean
  /** Shows a task just added in a list that has it, and offers to undo it. */
  readonly showAdded: OnAdded
}

/** Where «＋» of a screen puts a new task: as in `list`, on `day`. */
export type NewTaskPlace = { list: ListContext; day: string | null }

/** Hears of a task just created; `details` asks to open them, as after the full form. */
export type OnAdded = (task: TaskOccurrence, options: { details: boolean }) => void

type NewTaskProps = {
  space: NewTaskSpace
  place: NewTaskPlace
  firstTitle: string
  /** The draft opened instead of the title typed before it, which the next sheet starts with. */
  onSetAside: (title: string) => void
  onAdded: OnAdded
  onClose: () => void
}

/** What the full form is opened for. */
type OpenFormOptions = { schedules?: boolean }

const withLabel = (labels: readonly string[], label: string, given: boolean) => {
  const others = labels.filter((other) => other !== label)
  return given ? [...others, label] : others
}

/** The part of the editor of the note the form itself needs. */
type Editor = Pick<NoteEditor, 'editing' | 'leave' | 'abandon'>

/**
 * «Новая задача» of a sheet: first a title with the day, the project and the labels of its place, then,
 * as the full form, all of it over the only draft of the space. There every change is saved, and an empty
 * form keeps no draft (spec #3, decision 1). The fields are of React Hook Form, which draws only them.
 */
export class NewTaskStore {
  readonly form: ReturnType<typeof createFormControl<TaskDraft>>
  readonly place: NewTaskPlace
  readonly space: NewTaskSpace
  readonly picker: LabelPicker
  /** Whether the form is full, so that its input is the draft of the space. */
  isFull = false
  /** Whether the space has a draft to continue; null until it is known. */
  hasDraft: boolean | null = null
  /** The full form is opened for its schedule, as for a day its row does not offer. */
  schedulesFirst = false
  /** What to correct in the title the user tried to create a task with. */
  titleProblem: string | null = null
  /** Whether the title typed for the next subtask was to be added. */
  isChildTried = false
  /** Whether the user tried to create a task with a subtask, or a note, to correct. */
  isChildWrong = false
  isNoteWrong = false
  /** The subtask of the draft whose sheet is open, by its id there. */
  openedChild: string | null = null
  /** A task added with its title only, and the one of the draft. */
  readonly quick: Command<void, TaskOccurrence>
  readonly full: Command<void, TaskOccurrence>
  /** Reads the draft for the full form, which stays closed if it cannot be read. */
  readonly opening: Command<void, TaskDraft | null>
  readonly subtaskField: { current: TextInputInstance | null } = { current: null }
  private editor: Editor = { editing: false, leave: async () => true, abandon() {} }
  private readonly keeper: ReturnType<typeof createDraftKeeper>
  private readonly follow: () => void
  private readonly props: NewTaskProps
  /** The task is created: what still comes, as a label that was being created, begins no other draft. */
  private isDone = false
  private isShown = false

  constructor(props: NewTaskProps) {
    const { space, place, firstTitle } = props
    this.props = props
    this.space = space
    this.place = place
    this.form = createFormControl<TaskDraft>({
      defaultValues: { ...this.firstDraft(), title: firstTitle },
    })
    this.picker = new LabelPicker(space.stores.labels, ({ id }, given) => this.setLabel(id, given))
    const file = () => tasksFor(space.owner)
    this.keeper = createDraftKeeper({
      read: async () => file().readDraft(),
      save: async (draft) => file().saveDraft(draft),
      remove: async () => file().deleteDraft(),
      create: async () => file().createTaskFromDraft(),
    })
    this.follow = followed(this.keeper.subscribe)
    this.opening = new Command(this.keeper.read)
    this.quick = new Command(async () => {
      const { title, day, project, labels } = this.form.getValues()
      return file().createTask({ title, day, project, labels })
    })
    this.full = new Command(this.keeper.create)
    makeObservable(this, {
      ...{ isFull: observable, hasDraft: observable, schedulesFirst: observable },
      ...{ titleProblem: observable, isChildTried: observable, isChildWrong: observable },
      ...{ isNoteWrong: observable, openedChild: observableRef },
    })
  }

  /** The untouched form of the place. */
  private firstDraft(): TaskDraft {
    const { list, day } = this.place
    return { ...newDraft(list, this.space.stores.today), day }
  }

  get isCreating() {
    return this.quick.isRunning || this.full.isRunning
  }
  /** The last input could not be saved. */
  get isUnsaved() {
    this.follow()
    return this.keeper.state().failed
  }
  /** Why `project` takes no task: another device may archive it, and what is typed waits for another one. */
  projectProblem(project: string | null) {
    const projects = this.space.stores.projects.data
    return projects && chosenProjectProblem(project, projects)
  }
  /** What to correct in the title typed for the next subtask, once it was to be added. */
  childProblem(typed: string) {
    return this.isChildTried ? newChildProblem(typed) : null
  }

  /** The sheet is on screen until the returned stop is called. */
  start() {
    this.isShown = true
    const tell = (hasDraft: boolean) => {
      if (this.isShown) runInAction(() => (this.hasDraft = hasDraft))
    }
    // `openForm` reads a draft that could not be read again and tells about the failure.
    this.keeper.read().then(
      (draft) => tell(draft !== null),
      () => tell(false),
    )
    return () => {
      this.isShown = false
    }
  }
  attachEditor(editor: Editor) {
    this.editor = editor
  }

  readonly change = (change: Partial<TaskDraft>) => {
    if (this.isDone) return
    for (const name of Object.keys(change) as (keyof TaskDraft)[])
      this.form.setValue(name, change[name])
    if (this.isFull) this.keeper.change(this.form.getValues())
  }
  readonly type = (title: string) => {
    runInAction(() => (this.titleProblem = null))
    this.change({ title })
  }
  /** Writes the last input again after a failure; tells whether the file holds it. */
  readonly save = () => this.keeper.save()
  /** Gives the task a label by its id, or takes it away. */
  readonly setLabel = (label: string, given: boolean) =>
    this.change({ labels: withLabel(this.form.getValues('labels'), label, given) })

  readonly typeChild = (newChild: string) => {
    runInAction(() => (this.isChildTried = false))
    this.change({ newChild })
  }
  /** Makes the typed title a subtask of the draft; false if it is to be corrected first. */
  readonly addChild = () => {
    const draft = this.form.getValues()
    if (this.isDone || draft.newChild.trim() === '') return true
    const { children, newChild } = withTypedChild(draft, randomUUID())
    const isAdded = children !== draft.children
    runInAction(() => (this.isChildTried = !isAdded))
    if (isAdded) this.change({ children, newChild })
    return isAdded
  }
  changeChild(id: string, change: (child: DraftChild) => Partial<DraftChild>) {
    const children = this.form.getValues('children')
    if (children.some((child) => child.id === id))
      this.change({
        children: children.map((child) =>
          child.id === id ? { ...child, ...change(child) } : child,
        ),
      })
  }
  setChildLabel(id: string, label: string, given: boolean) {
    this.changeChild(id, ({ labels }) => ({ labels: withLabel(labels, label, given) }))
  }
  readonly openChild = (id: string) => {
    this.leaveFields()
    runInAction(() => (this.openedChild = id))
  }
  readonly closeChild = () => runInAction(() => (this.openedChild = null))
  askToRemoveChild({ id, title }: DraftChild) {
    SystemDialog.alert(
      'Удалить подзадачу?',
      `«${title.trim()}» со всем введённым будет удалена из черновика.`,
      [
        { text: 'Оставить', style: 'cancel' },
        {
          text: 'Удалить',
          style: 'destructive',
          onPress: () => {
            this.closeChild()
            this.change({
              children: this.form.getValues('children').filter((child) => child.id !== id),
            })
          },
        },
      ],
      { cancelable: true },
    )
  }

  /** Another control of the form is used, so the user is done with its fields. */
  readonly leaveFields = () => {
    // The editor of the note does not hear `Keyboard.dismiss`.
    void this.editor.leave()
    Keyboard.dismiss()
  }
  /** The same for the note alone; the keyboard of another field stays under a menu. */
  readonly leaveNote = () => {
    if (this.editor.editing) this.leaveFields()
  }

  /** Turns the row into the full form with the stored draft or, without one, with what is typed. */
  readonly openForm = async ({ schedules = false }: OpenFormOptions = {}) => {
    // A second press while the draft is being read would set aside its title instead of the typed one.
    if (this.opening.isRunning || this.isFull) return
    if (this.quick.isFailed) this.quick.reset()
    runInAction(() => (this.schedulesFirst = schedules))
    const opened = await this.opening.run()
    if (!opened || !this.isShown) return
    // The stored draft stays as it is, whatever was typed before.
    if (opened.result) {
      this.props.onSetAside(this.form.getValues('title'))
      this.form.reset(opened.result)
    }
    runInAction(() => (this.isFull = true))
    if (!opened.result) this.keeper.change(this.form.getValues())
  }

  /** Creates the task, or shows what is to be corrected first. */
  readonly create = () => {
    const draft = this.form.getValues()
    // A second press while the task is being written must not add it twice.
    if (this.isCreating || this.isDone || draft.title.trim() === '') return
    const invalid = titleProblem(draft.title)
    runInAction(() => (this.titleProblem = invalid))
    if (invalid !== null || this.projectProblem(draft.project) !== null) return
    if (noteProblem(draft.note) !== null)
      return runInAction(() => {
        this.isNoteWrong = true
      })
    if (!this.isFull) return void this.write(this.quick, { details: false })
    if (!this.addChild()) return this.subtaskField.current?.focus()
    const wrong = draft.children.find((each) => draftChildProblem(each) !== null)
    if (wrong) {
      runInAction(() => (this.isChildWrong = true))
      return this.openChild(wrong.id)
    }
    void this.write(this.full, { details: true })
  }
  private async write(command: Command<void, TaskOccurrence>, options: { details: boolean }) {
    const created = await command.run()
    if (!created) return
    this.isDone = true
    // The sheet may have been closed while the task was being written: it is told all the same.
    this.props.onClose()
    this.props.onAdded(created.result, options)
  }

  /** Closes the sheet once the draft is saved or the input that could not be is given up. */
  readonly close = async () => {
    const { onClose } = this.props
    if (!this.isFull || ((await this.editor.leave()) && (await this.keeper.save())))
      return onClose()
    SystemDialog.alert(
      'Черновик не сохранён',
      'Не удалось записать последние изменения. Если закрыть форму без сохранения, они пропадут.',
      [
        { text: 'Не сохранять', style: 'destructive', onPress: onClose },
        { text: 'Повторить', onPress: () => void this.close() },
      ],
      { cancelable: true },
    )
  }
  /** Deletes the draft and closes the form once the user confirms it. */
  readonly askToDiscard = () => {
    // The keyboard would come back after the dialog, over a form that is closing.
    this.leaveFields()
    SystemDialog.alert(
      'Удалить черновик?',
      'Название, расписание, приоритет, проект, подзадачи, метки, параметры помодоро и заметка новой задачи будут удалены.',
      [
        { text: 'Оставить', style: 'cancel' },
        {
          text: 'Удалить',
          style: 'destructive',
          onPress: () => {
            runInAction(() => (this.titleProblem = null))
            // An open note would come back with the next letter.
            this.editor.abandon()
            if (this.full.isFailed) this.full.reset()
            this.change(this.firstDraft())
            void this.close()
          },
        },
      ],
      { cancelable: true },
    )
  }
}
